# api.R — Pneumonia Risk API (R/Plumber)
# 兼容：本地 Docker 与 AWS SageMaker（/invocations）
# 需要文件：
#   - models/lab_design_formula.rds      (含 formula/terms/coef_names/factor_levels)
#   - models/lab_cvfit_ridge.rds         (可选，glmnet 模型)
#   - models/lab_glm_logit.rds           (可选，glm 二选一)
# 模型优先级：LAB_MODEL_PATH(env) > 默认 ridge -> 若无 -> LAB_GLM_PATH(env) > 默认 glm

options(stringsAsFactors = FALSE)

# ---- 依赖（容器内已安装；本地直跑也做容错） ----
req <- function(pkg) { if (!requireNamespace(pkg, quietly = TRUE)) install.packages(pkg); suppressPackageStartupMessages(library(pkg, character.only = TRUE)) }
req("plumber"); req("jsonlite"); req("dplyr")

# ---- 路径与配置（可用环境变量覆盖） ----
MODEL_GLMNET_PATH <- Sys.getenv("LAB_MODEL_PATH", unset = "models/lab_cvfit_ridge.rds")
MODEL_GLM_PATH    <- Sys.getenv("LAB_GLM_PATH",   unset = "models/lab_glm_logit.rds")
DESIGN_PATH       <- Sys.getenv("LAB_FORM_PATH",  unset = "models/lab_design_formula.rds")
THRESHOLD         <- as.numeric(Sys.getenv("LAB_THRESHOLD", "0.5"))

if (!file.exists(DESIGN_PATH)) stop("Missing design file: ", DESIGN_PATH)
design_meta <- readRDS(DESIGN_PATH)

# ---- 模型加载（全局缓存） ----
USE_GLMNET <- FALSE
model_obj  <- NULL

load_model <- function() {
  # 优先使用 glmnet；不存在则尝试 glm
  if (file.exists(MODEL_GLMNET_PATH)) {
    req("glmnet")
    m <- readRDS(MODEL_GLMNET_PATH)
    assign("USE_GLMNET", TRUE, envir = .GlobalEnv)
    assign("model_obj",  m,    envir = .GlobalEnv)
    return(invisible(TRUE))
  }
  if (file.exists(MODEL_GLM_PATH)) {
    m <- readRDS(MODEL_GLM_PATH)
    assign("USE_GLMNET", FALSE, envir = .GlobalEnv)
    assign("model_obj",  m,     envir = .GlobalEnv)
    return(invisible(TRUE))
  }
  stop("Missing model rds: put ridge at ", MODEL_GLMNET_PATH, " or glm at ", MODEL_GLM_PATH)
}

if (is.null(model_obj)) load_model()

# ---- 工具函数：字段规整 ----
make_numeric_view <- function(df) {
  n <- nrow(df)
  na_num <- function() rep(NA_real_, n)
  has <- function(nm) nm %in% names(df)

  temp <- dplyr::coalesce(if (has("temp_c")) df$temp_c else na_num(),
                          if (has("temp_c_max")) df$temp_c_max else na_num())
  rr   <- dplyr::coalesce(if (has("rr")) df$rr else na_num(),
                          if (has("rr_max")) df$rr_max else na_num())
  pfr <- dplyr::coalesce(
    if (has("pfratio")) df$pfratio else na_num(),
    {
      pao2 <- if (has("pao2")) df$pao2 else na_num()
      fio2 <- if (has("fio2")) df$fio2 else na_num()
      ifelse(!is.na(pao2) & !is.na(fio2) & fio2 > 0, pao2/fio2, NA_real_)
    },
    if (has("pao2_fio2")) df$pao2_fio2 else na_num()
  )

  out <- df
  out$temp_c  <- temp
  out$rr      <- rr
  out$pfratio <- pfr

  keep <- intersect(c("patient_day_id","age","temp_c","wbc","rr","pfratio",
                      "fio2","pao2","pao2_fio2","o2_device"), names(out))
  out[, keep, drop = FALSE]
}

normalize_o2_device <- function(x) {
  x0 <- tolower(trimws(ifelse(is.na(x) | x == "", "unknown", x)))
  dplyr::case_when(
    x0 %in% c("ra","room air","roomair","none","no") ~ "Room air",
    x0 %in% c("nc","nasal","nasal cannula") ~ "Nasal cannula",
    x0 %in% c("mask","simple mask","vm","venturi","venturi mask") ~ "Mask/Venturi",
    x0 %in% c("nrb","nonrebreather","non-rebreather") ~ "NRB",
    x0 %in% c("hf","hfnc","hf_nc","high flow","high-flow nasal cannula") ~ "HFNC",
    x0 %in% c("cpap","bipap","niv") ~ "NIV",
    x0 %in% c("ett","vent","ventilator","mv","mechanical ventilation") ~ "MV",
    TRUE ~ "Other"
  )
}

# ---- 推理主函数：返回统一结构 ----
run_predict <- function(newdf) {
  if (!is.data.frame(newdf)) newdf <- as.data.frame(newdf, stringsAsFactors = FALSE)

  newdf <- make_numeric_view(newdf)

  # 类别型对齐
  if (!is.null(design_meta$factor_levels$o2_device) && "o2_device" %in% names(newdf)) {
    newdf$o2_device <- factor(
      normalize_o2_device(newdf$o2_device),
      levels = design_meta$factor_levels$o2_device
    )
  }

  # 训练时的 target 字段不要出现在 newdata 里
  if ("symptom_rule_met" %in% names(newdf)) newdf$symptom_rule_met <- NULL

  # 预测
  if (USE_GLMNET) {
    # 用训练时的 formula 生成矩阵，并对齐到 coef_names
    mm <- model.matrix(design_meta$formula, data = newdf)[, -1, drop = FALSE]
    want <- design_meta$coef_names
    X <- matrix(0, nrow = nrow(mm), ncol = length(want), dimnames = list(NULL, want))
    common <- intersect(colnames(mm), want)
    if (length(common)) X[, common] <- mm[, common, drop = FALSE]

    # 兼容不同保存方式的 lambda 选择
    s_name <- if ("lambda.min" %in% names(model_obj)) "lambda.min" else "lambda.1se"
    p <- as.numeric(predict(model_obj, newx = X, s = s_name, type = "response"))
  } else {
    # glm: 使用训练 terms（优先 design_meta$terms）
    trm <- if (!is.null(design_meta$terms)) design_meta$terms else stats::terms(model_obj)
    trm_nr <- stats::delete.response(trm)
    mf <- model.frame(trm_nr, data = newdf, na.action = na.pass)
    p  <- as.numeric(predict(model_obj, newdata = mf, type = "response"))
  }

  p <- pmin(pmax(p, 0), 1) # clamp to [0,1]

  # 输出结构：与前端/第二模型保持一致
  df_out <- data.frame(
    prob_pneumonia = round(p, 6),
    prob_normal    = round(1 - p, 6),
    threshold      = THRESHOLD,
    label          = ifelse(p >= THRESHOLD, "pneumonia", "normal"),
    stringsAsFactors = FALSE
  )
  rownames(df_out) <- NULL

  # 单行时返回对象，多行时返回数组（更友好）
  if (nrow(df_out) == 1L) as.list(df_out[1, , drop = FALSE]) else df_out
}

# ---- Plumber API ----
#* @apiTitle Pneumonia Risk API
#* @apiDescription Predict with glm/glmnet model. Endpoints: GET /ping, POST /invocations (alias: /predict)

# 健康检查
#* @get /ping
#* @serializer json
function(){
  list(
    status = "ok",
    model  = if (USE_GLMNET) "glmnet(ridge)" else "glm(logistic)",
    threshold = THRESHOLD,
    time = as.character(Sys.time())
  )
}

# 主页
#* @get /
#* @serializer json
function(){
  list(message="Pneumonia Risk API",
       endpoints=c("GET /ping","POST /invocations","POST /predict"),
       model=if (USE_GLMNET) "glmnet(ridge)" else "glm(logistic)",
       threshold=THRESHOLD)
}

# 推理（SageMaker 标准路径）
#* @post /invocations
#* @serializer json
function(req, res) {
  tryCatch({
    raw <- req$postBody
    if (is.null(raw) || nchar(raw) == 0) return(list(error="empty body"))
    payload <- jsonlite::fromJSON(raw, simplifyDataFrame = TRUE)
    run_predict(payload)
  }, error = function(e){
    res$status <- 500
    list(error = paste0("predict failed: ", conditionMessage(e)))
  })
}

# 兼容旧路径
#* @post /predict
#* @serializer json
function(req, res) {
  # 直接复用 /invocations
  # plumber 会把 req 传进来，调用上面的逻辑即可
  tryCatch({
    raw <- req$postBody
    if (is.null(raw) || nchar(raw) == 0) return(list(error="empty body"))
    payload <- jsonlite::fromJSON(raw, simplifyDataFrame = TRUE)
    run_predict(payload)
  }, error = function(e){
    res$status <- 500
    list(error = paste0("predict failed: ", conditionMessage(e)))
  })
}
