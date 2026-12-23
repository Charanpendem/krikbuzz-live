FROM node:24-bookworm-slim
WORKDIR /srv
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /srv/data && chown node:node /srv/data
COPY public/ public/
COPY server/ server/
USER node
ENV PORT=3000 DATA_DIR=/srv/data
EXPOSE 3000
CMD ["npm","start"]
