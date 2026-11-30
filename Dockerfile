FROM node:20-alpine

WORKDIR /app

COPY package.json tsconfig.base.json tsconfig.json ./
COPY packages/ast-extractor/package.json packages/ast-extractor/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/pbt-verifier/package.json packages/pbt-verifier/
COPY packages/resurrected-services/package.json packages/resurrected-services/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm install

COPY . .

CMD ["npm", "run", "dashboard"]
