FROM rstudio/plumber:latest

RUN R -e "install.packages(c('jsonlite','glmnet','dplyr'), repos='https://cloud.r-project.org')"

WORKDIR /app
COPY api.R /app/api.R

# 🔁 关键：把文件放在 /app/models（不要用 /opt/ml/model）
COPY models/lab_glm_logit.rds      /app/models/lab_glm_logit.rds
COPY models/lab_design_formula.rds /app/models/lab_design_formula.rds

RUN printf '#!/bin/bash\nR -e '\''pr <- plumber::plumb("/app/api.R"); pr$run(host="0.0.0.0", port=8080)'\''\n' \
  > /usr/local/bin/serve && chmod +x /usr/local/bin/serve

ENTRYPOINT []
EXPOSE 8080
ENV PORT=8080
CMD ["serve"]
