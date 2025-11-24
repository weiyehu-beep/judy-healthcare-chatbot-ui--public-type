FROM rstudio/plumber:latest

# 依赖
RUN R -e "install.packages(c('jsonlite','glmnet','dplyr'), repos='https://cloud.r-project.org')"

WORKDIR /app
COPY api.R /app/api.R
COPY lab_cvfit_ridge.rds /opt/ml/model/lab_cvfit_ridge.rds
COPY lab_design_formula.rds /opt/ml/model/lab_design_formula.rds

# 关键：用单引号包裹 R -e 的整段表达式，避免 $run 被 shell 展开
RUN printf '#!/bin/bash\nR -e '\''pr <- plumber::plumb("/app/api.R"); pr$run(host="0.0.0.0", port=8080)'\''\n' \
  > /usr/local/bin/serve && chmod +x /usr/local/bin/serve

# 清掉基础镜像的 ENTRYPOINT，确保直接运行我们的 serve
ENTRYPOINT []

EXPOSE 8080
ENV PORT=8080
ENV LAB_MODEL_PATH=/opt/ml/model/lab_cvfit_ridge.rds
ENV LAB_FORM_PATH=/opt/ml/model/lab_design_formula.rds

CMD ["serve"]
