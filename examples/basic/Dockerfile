# Built from the root of the repository, because the example uses the package next to it.
FROM node:24-alpine
WORKDIR /repo
RUN npm install --global pnpm@12.18.0
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build && pnpm --filter nestjs-vitals-example build
USER node
# The name of a file on the dashboard is relative to the folder the process runs in.
CMD ["node", "examples/basic/dist/main.js"]
