# =========================================================
# api.R — Pneumonia Risk API (GLM-only, for SageMaker)
#
# - 只用 GLM 模型：/app/models/lab_glm_logit.rds
# - 设计文件：/app/models/lab_design_formula.rds
# - 提供：
#     GET  /ping
#     POST /invocations  (SageMaker)
#     POST /predict      (本地测试用)
# =========================================================

options(stringsAsFactors = FALSE)

# ---- 依赖 ----
req <- function(pkg) {
  if (!requireNamespace(pkg, quietly = TRUE)) install.packages(pkg)
  suppressPackageStartupMessages(library(pkg, character.only = TRUE))
}

req("plumber")
req("jsonlite")
req("dplyr")

# ---- 配置（可被环境变量覆盖） ----
DESIGN_PATH <- Sys.getenv("LAB_FORM_PATH", "/app/models/lab_design_formula.rds")
MODEL_GLM_PATH <- Sys.getenv("LAB_GLM_PATH", "/app/models/lab_glm_logit.rds")
THRESHOLD <- as.numeric(Sys.getenv("LAB_THRESHOLD", "0.5"))

message("[config] DESIGN_PATH   = ", DESIGN_PATH)
message("[config] MODEL_GLM    = ", MODEL_GLM_PATH)
message("[config] THRESHOLD    = ", THRESHOLD)

# ---- 读入设计文件和 GLM 模型（启动时一次性完成，失败直接报错） ----
if (!file.exists(DESIGN_PATH)) {
  stop("[init] design file not found at: ", DESIGN_PATH)
}
design_meta <- readRDS(DESIGN_PATH)
message("[init] loaded design_meta from ", DESIGN_PATH)

if (!file.exists(MODEL_GLM_PATH)) {
  stop("[init] GLM model file not found at: ", MODEL_GLM_PATH)
}
glm_model <- readRDS(MODEL_GLM_PATH)
message("[init] loaded GLM model from ", MODEL_GLM_PATH,
        " class = ", paste(class(glm_model), collapse = ","))

# ---- 辅助函数 ----
normalize_o2_device <- function(x) {
  x0 <- tolower(trimws(ifelse(is.na(x) | x == "", "unknown", x)))
  dplyr::case_when(
    x0 %in% c("ra","room air","roomair","none","no")                    ~ "Room air",
    x0 %in% c("nc","nasal","nasal cannula")                              ~ "Nasal cannula",
    x0 %in% c("mask","simple mask","vm","venturi","venturi mask")        ~ "Mask/Venturi",
    x0 %in% c("nrb","nonrebreather","non-rebreather")                    ~ "NRB",
    x0 %in% c("hf","hfnc","hf_nc","high flow","high-flow nasal cannula") ~ "HFNC",
    x0 %in% c("cpap","bipap","niv")                                      ~ "NIV",
    x0 %in% c("ett","vent","ventilator","mv","mechanical ventilation")   ~ "MV",
    TRUE                                                                  ~ "Other"
  )
}

make_numeric_view <- function(df) {
  out <- df

  # 必要的数值字段
  num_fields <- c("age","temp_c","wbc","rr","fio2","pao2","pfratio")
  for (nm in num_fields) {
    if (nm %in% names(out)) {
      out[[nm]] <- as.numeric(out[[nm]])
    }
  }

  # 根据 pao2 / fio2 计算 pfratio
  if (!"pfratio" %in% names(out) && all(c("pao2","fio2") %in% names(out))) {
    out$pfratio <- out$pao2 / pmax(out$fio2, 1e-6)
  }

  out
}

# ---- 推理主逻辑（只用 glm_model） ----
run_predict <- function(newdf) {
  if (!is.data.frame(newdf)) {
    newdf <- as.data.frame(newdf, stringsAsFactors = FALSE)
  }

  newdf <- make_numeric_view(newdf)

  # 对齐 o2_device 的 factor 水平
  if (!is.null(design_meta$factor_levels$o2_device) &&
      "o2_device" %in% names(newdf)) {
    newdf$o2_device <- factor(
      normalize_o2_device(newdf$o2_device),
      levels = design_meta$factor_levels$o2_device
    )
  }

  # 目标变量不要放进 newdata
  if ("symptom_rule_met" %in% names(newdf)) {
    newdf$symptom_rule_met <- NULL
  }

  # GLM logistic 预测
  p <- as.numeric(
    predict(glm_model,
            newdata = newdf,
            type    = "response")
  )

  p <- pmin(pmax(p, 0), 1)

  data.frame(
    prob_pneumonia = round(p, 6),
    prob_normal    = round(1 - p, 6),
    threshold      = THRESHOLD,
    label          = ifelse(p >= THRESHOLD, "pneumonia", "normal"),
    stringsAsFactors = FALSE
  )
}

# ---- 健康检查 ----

#* @get /ping
#* @serializer json
function() {
  list(
    status       = "ok",
    model        = "glm(logistic)",
    threshold    = THRESHOLD,
    time         = as.character(Sys.time()),
    files        = list(
      form = DESIGN_PATH,
      glm  = MODEL_GLM_PATH
    ),
    model_loaded = !is.null(glm_model)
  )
}

#* @get /
#* @serializer json
function() {
  list(
    message   = "Pneumonia Risk API (GLM-only)",
    endpoints = c("GET /ping", "POST /invocations", "POST /predict"),
    model     = "glm(logistic)",
    threshold = THRESHOLD
  )
}

# ---- SageMaker 标准推理 ----

#* @post /invocations
#* @serializer json
function(req, res) {
  tryCatch({
    raw <- req$postBody
    if (is.null(raw) || nchar(raw) == 0) {
      return(list(error = "empty body"))
    }
    payload <- jsonlite::fromJSON(raw, simplifyDataFrame = TRUE)
    run_predict(payload)

  }, error = function(e) {
    res$status <- 500
    list(error = paste0("predict failed: ", conditionMessage(e)))
  })
}

# ---- 本地 /predict （方便你在 Docker 本地测试）----

#* @post /predict
#* @serializer json
function(req, res) {
  tryCatch({
    raw <- req$postBody
    if (is.null(raw) || nchar(raw) == 0) {
      return(list(error = "empty body"))
    }
    payload <- jsonlite::fromJSON(raw, simplifyDataFrame = TRUE)
    run_predict(payload)

  }, error = function(e) {
    res$status <- 500
    list(error = paste0("predict failed: ", conditionMessage(e)))
  })
}
