FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /store && chown node:node /store
COPY data ./data
COPY public ./public
COPY server.js commerce.js genie.js memory.js browse.js model.js restrictions.js ./
ENV HOST=0.0.0.0 PORT=3000 DB_PATH=/store/twiggy.db NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node","server.js"]
