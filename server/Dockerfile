FROM node:26.13.0-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

RUN mkdir -p /app/tmp /app/uploads /app/firestore/main/uploads /app/data \
    && chown -R node:node /app/tmp /app/uploads /app/firestore/main/uploads /app/data

ENV NODE_ENV=production
ENV GOOGLE_TOKENS_PATH=/app/data/tokens.json

USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD node -e "const p=process.env.PORT||5000;const r=require('http').get('http://127.0.0.1:'+p+'/health',{timeout:3000},res=>{res.resume();process.exit(res.statusCode===200?0:1)});r.on('timeout',()=>{r.destroy();process.exit(1)});r.on('error',()=>process.exit(1));"

CMD ["node", "server.js"]
