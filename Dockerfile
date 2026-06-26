
FROM node:18-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./
RUN npm install --production

# Copy ALL source code
COPY src/ ./src/

# Create entry point
CMD ["node", "src/railway.js"]
