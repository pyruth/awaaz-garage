# Small image, no build step: the app has no npm dependencies.
FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY server ./server
COPY public ./public

USER node
EXPOSE 3000

CMD ["node", "server/index.js"]
