# api.R (ASCII-safe)
# Start: library(plumber); pr <- plumb("api.R"); pr$setDocs("swagger"); pr$run(host="127.0.0.1", port=8000)

if (!requireNamespace("plumber", quietly = TRUE)) install.packages("plumber")
if (!requireNamespace("jsonlite", quietly = TRUE)) install.packages("jsonlite")
if (!requireNamespace("dplyr", quietly = TRUE)) install.packages("dplyr")

suppressPackageStartupMessages({
  library(plumber)
  library(jsonlite)
  library(dplyr)
})

MODEL_GLMNET_PATH <- "models/lab_cvfit_ridge.rds"   # 可留着；不存在就会走 GLM
MODEL_GLM_PATH    <- "models/lab_glm_logit.rds"
DESIGN_PATH       <- "models/lab_design_formula.rds"

if (!file.exists(DESIGN_PATH)) stop("missing lab_design_formula.rds")

design_meta <- readRDS(DESIGN_PATH)

USE_GLMNET <- FALSE
model_obj <- NULL

if (file.exists(MODEL_GLMNET_PATH)) {
  if (!requireNamespace("glmnet", quietly = TRUE)) install.packages("glmnet")
  library(glmnet)
  model_obj <- readRDS(MODEL_GLMNET_PATH)
  USE_GLMNET <- TRUE
} else if (file.exists(MODEL_GLM_PATH)) {
  model_obj <- readRDS(MODEL_GLM_PATH)
  USE_GLMNET <- FALSE
} else {
  stop("missing model rds: put lab_cvfit_ridge.rds or lab_glm_logit.rds in the same folder")
}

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

# OpenAPI info
#* @apiTitle Pneumonia Risk API
#* @apiDescription Predict with glm or glmnet model.

# Health check
#* @get /ping
#* @serializer json
function(){
  list(status="ok",
       model=if (USE_GLMNET) "glmnet(ridge)" else "glm(logistic)")
}

# Root info
#* @get /
#* @serializer json
function(){
  list(message="Pneumonia Risk API",
       model=if (USE_GLMNET) "glmnet(ridge)" else "glm(logistic)")
}

# Predict
#* @post /predict
#* @param payload:object The JSON request body.
#* @serializer json
function(payload = NULL, req, res){
  tryCatch({
    if (!is.null(payload)) {
      newdf <- if (is.data.frame(payload)) payload else as.data.frame(payload, stringsAsFactors = FALSE)
    } else {
      raw <- req$postBody
      if (is.null(raw) || nchar(raw) == 0) return(list(error="empty body"))
      newdf <- jsonlite::fromJSON(raw, simplifyDataFrame = TRUE)
      if (!is.data.frame(newdf)) newdf <- as.data.frame(newdf, stringsAsFactors = FALSE)
    }
    
    newdf <- make_numeric_view(newdf)
    if (!is.null(design_meta$factor_levels$o2_device) && "o2_device" %in% names(newdf)) {
      newdf$o2_device <- factor(
        normalize_o2_device(newdf$o2_device),
        levels = design_meta$factor_levels$o2_device
      )
    }
   
     # 移除 target 欄位，避免 model.frame 要求它存在
    if ("symptom_rule_met" %in% names(newdf)) newdf$symptom_rule_met <- NULL
    
    if (USE_GLMNET) {
      mm <- model.matrix(design_meta$formula, data = newdf)[, -1, drop = FALSE]
      want <- design_meta$coef_names
      X <- matrix(0, nrow = nrow(mm), ncol = length(want),
                  dimnames = list(NULL, want))
      common <- intersect(colnames(mm), want)
      if (length(common)) X[, common] <- mm[, common, drop = FALSE]
      p <- as.numeric(predict(model_obj, newx = X, s = "lambda.min", type = "response"))
    } else {
      # 取出訓練時的 terms；若設計檔沒有，就用模型本身的
      trm <- if (!is.null(design_meta$terms)) design_meta$terms else stats::terms(model_obj)
      trm_nr <- stats::delete.response(trm)  # 把左邊的 y 移除
      
      # 用「不含 response」的 terms 來建 newdata
      mf <- model.frame(trm_nr, data = newdf, na.action = na.pass)
      
      # 預測一定要用剛剛的 mf（或直接 newdf 也行，但 mf 較保險）
      p  <- as.numeric(predict(model_obj, newdata = mf, type = "response"))
    }
    
    data.frame(prob = round(p, 4))
  }, error = function(e){
    list(error = paste0("predict failed: ", conditionMessage(e)))
  })
}
