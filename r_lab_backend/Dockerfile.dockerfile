FROM rocker/r-ver:4.3.2

RUN apt-get update && apt-get install -y \
    libcurl4-openssl-dev libssl-dev libxml2-dev libgit2-dev \
    && rm -rf /var/lib/apt/lists/*

RUN R -e "install.packages(c('plumber','jsonlite','dplyr','glmnet','magrittr'))"

WORKDIR /app
COPY api.R /app/api.R
COPY models /app/models

ENV LAB_MODEL_PATH=/app/models/lab_cvfit_ridge.rds
ENV LAB_FORM_PATH=/app/models/lab_design_formula.rds

EXPOSE 8000
CMD ["R", "-e", "pr <- plumber::plumb('/app/api.R'); pr$run(host='0.0.0.0', port=8000)"]
