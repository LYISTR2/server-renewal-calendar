FROM node:22-alpine

WORKDIR /app

# Copy application source (zero external npm dependencies)
COPY package.json ./
COPY src ./src
COPY public ./public

# Persistent SQLite volume
RUN mkdir -p /app/data
VOLUME ["/app/data"]

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3847
ENV DB_PATH=/app/data/renewals.db

EXPOSE 3847

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3847) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
