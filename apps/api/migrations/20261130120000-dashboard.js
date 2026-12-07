'use strict';
const fs = require('fs');
const path = require('path');
exports.up = async db =>
  db.runSql(
    await fs.promises.readFile(
      path.join(__dirname, 'sqls', '20261130120000-dashboard-up.sql'),
      'utf8',
    ),
  );
exports.down = async db =>
  db.runSql(
    await fs.promises.readFile(
      path.join(__dirname, 'sqls', '20261130120000-dashboard-down.sql'),
      'utf8',
    ),
  );
