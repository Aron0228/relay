'use strict';
const fs = require('fs');
const path = require('path');
exports.up = async db => db.runSql(await fs.promises.readFile(path.join(__dirname, 'sqls', '20261126140000-assistant-chat-up.sql'), 'utf8'));
exports.down = async db => db.runSql(await fs.promises.readFile(path.join(__dirname, 'sqls', '20261126140000-assistant-chat-down.sql'), 'utf8'));
