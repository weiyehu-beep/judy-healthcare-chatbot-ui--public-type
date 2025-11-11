FROM rstudio/plumber:latest

WORKDIR /app
COPY . /app

# 这个镜像内部默认监听 8000 端口
EXPOSE 8000

# 关键：把 API 文件名作为参数交给内置 ENTRYPOINT
CMD ["api.R"]
