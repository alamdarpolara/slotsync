"use strict";

const http = require("node:http");
const net = require("node:net");

const TARGET_BACKLOG = 4096;
const KEEP_ALIVE_MS = 300_000;

const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function tunedListen(...args) {
  if (
    args.length >= 1 &&
    typeof args[0] === "object" &&
    args[0] !== null &&
    args[0].backlog === undefined
  ) {
    args[0] = { ...args[0], backlog: TARGET_BACKLOG };
  }
  return originalListen.apply(this, args);
};

const originalCreateServer = http.createServer;
http.createServer = function tunedCreateServer(...args) {
  const server = originalCreateServer.apply(this, args);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 5_000;
  server.requestTimeout = KEEP_ALIVE_MS;
  return server;
};
