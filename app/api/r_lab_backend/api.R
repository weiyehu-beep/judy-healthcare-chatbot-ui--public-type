# =====================================================
# api.R — Final, Swagger-friendly & Robust
# =====================================================
# Endpoints:
#   GET  /health     : status & model paths
#   POST /reload     : reload model files without restart
#   POST /predict    : lab probability (JSON body)
#   POST /fuse       : fuse p_imaging + p_clinical + p_lab (+immuno/fungal)
#
# Usage:
#   Rscript api.R
#   Then open http://127.0.0.1:8000/__docs__/
# =====================================================

library(plumber)
library(jsonlite)
library(dplyr)
library(glmnet)

# ---------------- Config ----------------
MODEL_PATH <- Sys.getenv("LAB_MODEL_PATH", unset = "lab_cvfit_ridge.rds")
FORM_PATH  <- Sys.getenv("LAB_FORM_PATH",  unset = "lab_design_formula.rds")

load_model <- function() {
  if (!file.exists(MODEL_PATH)) stop(sprintf("Model file not found: %s", MODEL_PATH))
  if (!file.exists(FORM_PATH))  stop(sprintf("Formula file not found: %s", FORM_PATH))
  list(model = readRDS(MODEL_PATH), form = readRDS(FORM_PATH))
}
.MODEL_CACHE <- load_model()

# -------------- Helpers -----------------
.required_lab_cols <- c(
  "BAL_cfu_ml","PSB_cfu_ml","ETA_cfu_ml","Lung_tissue_cfu_g",
  "BAL_semiq_meets_thresh","PSB_semiq_meets_thresh","ETA_semiq_meets_thresh",
  "BAL_intracellular_bacteria_pct",
  "histopath_abscess_or_pmn","histopath_fungal_invasion",
  "organism_identified_blood","organism_identified_pleural",
  "resp_pathogen_detected_non_culture","paired_serology_fourfold_rise",
  "legionella_urinary_antigen_pos"
)

to_logical <- function(x) {
  if (is.logical(x)) return(x)
  if (is.numeric(x)) return(x != 0)
  if (is.character(x)) {
    y <- tolower(trimws(x))
    return(y %in% c("true","1","t","yes"))
  }
  rep(FALSE, length(x))
}

sanitize_lab_df <- function(df) {
  num_cols <- c("BAL_cfu_ml","PSB_cfu_ml","ETA_cfu_ml",
                "Lung_tissue_cfu_g","BAL_intracellular_bacteria_pct")
  log_cols <- c("BAL_semiq_meets_thresh","PSB_semiq_meets_thresh","ETA_semiq_meets_thresh",
                "histopath_abscess_or_pmn","histopath_fungal_invasion",
                "organism_identified_blood","organism_identified_pleural",
                "resp_pathogen_detected_non_culture","paired_serology_fourfold_rise",
                "legionella_urinary_antigen_pos")
  
  if ("legionnella_urinary_antigen_pos" %in% names(df) &&
      !("legionella_urinary_antigen_pos" %in% names(df))) {
    df$legionella_urinary_antigen_pos <- df$legionnella_urinary_antigen_pos
  }
  
  for (c in intersect(num_cols, names(df))) {
    df[[c]] <- suppressWarnings(as.numeric(df[[c]]))
  }
  for (c in intersect(log_cols, names(df))) {
    df[[c]] <- to_logical(df[[c]])
  }
  df
}

coerce_logicals_to_int <- function(df) df %>% mutate(across(where(is.logical), as.integer))

# ---------------- Predict Core ----------------
predict_core <- function(df){
  df <- sanitize_lab_df(df)
  df2 <- df %>%
    mutate(
      meets_BAL  = (BAL_cfu_ml >= 1e4) | BAL_semiq_meets_thresh,
      meets_PSB  = (PSB_cfu_ml >= 1e3) | PSB_semiq_meets_thresh,
      meets_ETA  = (ETA_cfu_ml >= 1e5) | ETA_semiq_meets_thresh,
      meets_LUNG = (Lung_tissue_cfu_g >= 1e4),
      meets_BAL_intracellular = (BAL_intracellular_bacteria_pct >= 5),
      lab_rule_pass = as.integer(
        organism_identified_blood | organism_identified_pleural |
          meets_BAL | meets_PSB | meets_ETA | meets_LUNG | meets_BAL_intracellular |
          histopath_abscess_or_pmn | histopath_fungal_invasion |
          resp_pathogen_detected_non_culture | paired_serology_fourfold_rise |
          legionella_urinary_antigen_pos
      )
    )
  
  X_new <- model.matrix(.MODEL_CACHE$form, data = coerce_logicals_to_int(df2))[, -1, drop = FALSE]
  p_lab <- as.numeric(predict(.MODEL_CACHE$model, X_new, s = "lambda.min", type = "response"))
  
  hits <- lapply(seq_len(nrow(df2)), function(i){
    r <- df2[i,]
    c(
      if (isTRUE(r$organism_identified_blood)) "blood_culture_pos",
      if (isTRUE(r$organism_identified_pleural)) "pleural_culture_pos",
      if (isTRUE(r$meets_BAL)) "BAL_threshold_met",
      if (isTRUE(r$meets_PSB)) "PSB_threshold_met",
      if (isTRUE(r$meets_ETA)) "ETA_threshold_met",
      if (isTRUE(r$meets_LUNG)) "lung_tissue_threshold_met",
      if (isTRUE(r$meets_BAL_intracellular)) "BAL_intracellular>=5%",
      if (isTRUE(r$histopath_abscess_or_pmn)) "histology_abscess/PMN",
      if (isTRUE(r$histopath_fungal_invasion)) "histology_fungal_invasion",
      if (isTRUE(r$resp_pathogen_detected_non_culture)) "viral/other_PCR_or_antigen",
      if (isTRUE(r$paired_serology_fourfold_rise)) "paired_serology_4x",
      if (isTRUE(r$legionella_urinary_antigen_pos)) "legionella_UA_pos"
    )
  })
  
  list(p_lab = p_lab, lab_rule_pass = df2$lab_rule_pass, rule_hits = hits)
}

# ---------------- Utilities ----------------
.read_body_text <- function(req){
  txt <- tryCatch(req$postBody, error=function(e) NULL)
  if (!is.null(txt) && nzchar(txt)) return(txt)
  rb <- tryCatch(req$bodyRaw, error=function(e) raw())
  if (length(rb) > 0) {
    txt <- rawToChar(rb)
    if (nzchar(txt)) return(txt)
  }
  ri <- tryCatch(req$rook.input, error=function(e) NULL)
  if (!is.null(ri) && is.function(ri$read)) {
    got <- ri$read()
    if (inherits(got, "connection")) {
      txt <- tryCatch(paste(readLines(got, warn=FALSE), collapse=""), error=function(e) "")
      if (nzchar(txt)) return(txt)
    } else if (is.character(got) && nzchar(got)) {
      return(got)
    }
  }
  ""
}

# -------------- CORS --------------
#* @filter cors
function(req, res) {
  res$setHeader("Access-Control-Allow-Origin", "*")
  res$setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  res$setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
  if (req$REQUEST_METHOD == "OPTIONS") { res$status <- 200; return(list(status="ok")) }
  forward()
}

# ---------------- Endpoints ------------------
#* @get /
#* @serializer json
function() {
  list(message = "Pneumonia Lab API (v1)", ok = TRUE)
}

#* Health check
#* @get /health
#* @serializer json
function(){
  list(
    status="ok",
    model_file=normalizePath(MODEL_PATH, mustWork=FALSE),
    formula_file=normalizePath(FORM_PATH, mustWork=FALSE)
  )
}

#* Reload model files
#* @post /reload
#* @serializer json
function(){
  .MODEL_CACHE <<- load_model()
  list(reloaded=TRUE)
}

#* Predict lab probability (use JSON body)
#* @post /predict
#* @serializer json
function(req, res){
  body_txt <- .read_body_text(req)
  if (!nzchar(body_txt)) return(list(error="Empty or invalid JSON body"))
  
  payload <- tryCatch(jsonlite::fromJSON(body_txt, simplifyVector = FALSE),
                      error=function(e) NULL)
  if (is.null(payload)) return(list(error="Invalid JSON format"))
  
  df <- tryCatch(as.data.frame(payload, stringsAsFactors=FALSE), error=function(e) NULL)
  if (is.null(df) || nrow(df) < 1) return(list(error="JSON parsed but empty rows"))
  
  missing <- setdiff(.required_lab_cols, names(df))
  if (length(missing) > 0)
    return(list(error=paste("Missing fields:", paste(missing, collapse=", "))))
  
  tryCatch(predict_core(df),
           error=function(e) list(error=paste("Prediction error:", e$message)))
}

#* Predict lab probability (JSON body: single object or array)
#* @post /predict
#* @parser json
#* @param payload:object JSON body (single object or array)
#* @serializer json
function(payload){
  df <- tryCatch(as.data.frame(payload, stringsAsFactors = FALSE), error=function(e) NULL)
  if (is.null(df) || nrow(df) < 1) return(list(error="JSON parsed but empty rows"))

  missing <- setdiff(.required_lab_cols, names(df))
  if (length(missing) > 0)
    return(list(error=paste("Missing fields:", paste(missing, collapse=", "))))

  tryCatch(predict_core(df),
           error=function(e) list(error=paste("Prediction error:", e$message)))
}

#* Fuse imaging/clinical/lab probabilities (JSON body)
#* @post /fuse
#* @parser json
#* @param payload:object JSON body with p_imaging, p_clinical, p_lab, immunocompromised_flag, p_fungal_lab
#* @serializer json
function(payload){
  df <- tryCatch(as.data.frame(payload, stringsAsFactors = FALSE), error=function(e) NULL)
  if (is.null(df) || nrow(df) < 1) return(list(error="JSON parsed but empty rows"))

  if (!"immunocompromised_flag" %in% names(df)) df$immunocompromised_flag <- 0
  if (!"p_fungal_lab" %in% names(df) && "p_lab" %in% names(df)) df$p_fungal_lab <- df$p_lab

  req_cols <- c("p_imaging","p_clinical","p_lab","immunocompromised_flag","p_fungal_lab")
  miss <- setdiff(req_cols, names(df))
  if (length(miss) > 0)
    return(list(error=paste("Missing fields:", paste(miss, collapse=", "))))

  num_cols <- c("p_imaging","p_clinical","p_lab","p_fungal_lab")
  df[num_cols] <- lapply(df[num_cols], function(x) suppressWarnings(as.numeric(x)))
  df$immunocompromised_flag <- as.integer(df$immunocompromised_flag)

  pnu1 <- df$p_imaging * df$p_clinical
  pnu2 <- df$p_imaging * df$p_clinical * df$p_lab
  pnu3 <- df$p_imaging * df$p_clinical * df$p_fungal_lab * df$immunocompromised_flag

  top <- mapply(function(a,b,c){
    probs <- c(PNU1=a, PNU2=b, PNU3=c)
    names(probs)[which.max(probs)]
  }, pnu1, pnu2, pnu3)

  list(PNU1=pnu1, PNU2=pnu2, PNU3=pnu3, top_label=top)
}


# =====================================================
# 🚀 Auto-run when executed directly
# =====================================================
if (sys.nframe() == 0) {
  pr <- plumb("api.R")
  pr$run(host = "0.0.0.0", port = 8000)
}
