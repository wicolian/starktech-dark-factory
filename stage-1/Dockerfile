FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
RUN mkdir /data && chown node:node /data
ENV PORT=8080 DATA_DIR=/data
USER node
EXPOSE 8080
CMD ["node", "--max-old-space-size=2048", "src/server.ts"]
