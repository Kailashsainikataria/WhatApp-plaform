# MyWhat_app Platform — single container (serves API + frontend)
FROM node:20-alpine

WORKDIR /app

# install deps first (better caching)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# copy the app
COPY src ./src
COPY public ./public

# the app reads config from environment (.env provided at runtime)
EXPOSE 8080

CMD ["node", "src/server.js"]
