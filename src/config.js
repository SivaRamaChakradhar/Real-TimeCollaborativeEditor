const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const APP_PORT = Number(process.env.APP_PORT || 8080);
const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/collaboratordb';

module.exports = {
  APP_PORT,
  DATABASE_URL,
};
