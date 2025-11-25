FROM rstudio/plumber:latest

RUN R -e "install.packages(c('jsonlite','dplyr','glmnet'), repos='https://cloud.r-project.org')"

WORKDIR /app
COPY api.R /app/api.R

# 自己启动 plumber：监听 0.0.0.0:8080（适配 SageMaker）
RUN printf '#!/bin/bash\nR -e '\''pr <- plumber::plumb("/app/api.R"); pr$run(host="0.0.0.0", port=8080)'\''\n' \
  > /usr/local/bin/serve && chmod +x /usr/local/bin/serve

# **一定要把基础 ENTRYPOINT 清掉**，否则还是会把 CMD 当“脚本名”处理
ENTRYPOINT []

EXPOSE 8080
ENV PORT=8080
ENV LAB_GLM_PATH=/opt/ml/model/lab_glm_logit.rds
ENV LAB_FORM_PATH=/opt/ml/model/lab_design_formula.rds

CMD ["serve"]
