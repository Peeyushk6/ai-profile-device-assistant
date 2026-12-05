
# -----------------------------------------
# Stage 1: Build the NestJS application
# -----------------------------------------
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

RUN npm run build


# -----------------------------------------
# Stage 2: Install production dependencies
# -----------------------------------------
FROM node:20-alpine AS production-deps

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci --omit=dev


# -----------------------------------------
# Stage 3: Final production image
# -----------------------------------------
FROM node:20-alpine AS production

WORKDIR /app

ENV NODE_ENV=production

COPY --from=production-deps /app/node_modules ./node_modules

COPY --from=builder /app/dist ./dist

EXPOSE 3000

CMD ["node", "dist/main.js"]
