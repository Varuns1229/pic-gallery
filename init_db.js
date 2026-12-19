/**
 * Database Initialization Script
 * Creates the MySQL database and tables for the Art of Impact like system.
 * Run once: node init_db.js
 */
require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_NAME = process.env.MYSQL_DATABASE || 'art_of_impact';

async function initDatabase() {
  console.log('🔧 Connecting to MySQL...');

  // Connect without database first to create it
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || 'localhost',
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    port: parseInt(process.env.MYSQL_PORT) || 3306,
  });

  console.log('✅ Connected to MySQL');

  // Create database
  await connection.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  console.log(`✅ Database "${DB_NAME}" ensured`);

  // Switch to the database
  await connection.query(`USE \`${DB_NAME}\``);

  // Create users table — people who signed in with NIIT SSO
  await connection.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(255) NOT NULL UNIQUE,
      name VARCHAR(255) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_login_at TIMESTAMP NULL DEFAULT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  console.log('✅ Table "users" ensured');

  // Create likes table
  // post_id is the artwork id from the frontend (e.g. "m-pintu-1"); user_id is who liked it.
  // One like per user per post. machine_id is only kept for likes made before sign-in existed.
  await connection.query(`
    CREATE TABLE IF NOT EXISTS likes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      post_id VARCHAR(64) DEFAULT NULL,
      user_id INT DEFAULT NULL,
      machine_id VARCHAR(128) DEFAULT NULL,
      ip_address VARCHAR(45) DEFAULT '',
      user_agent TEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      KEY idx_user (user_id),
      UNIQUE KEY unique_user_like (post_id, user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // Migrate older likes tables: per maker per machine → per post per machine → per post per user.
  // Every step checks first, so this is safe to run again.
  const hasColumn = async (col) => (await connection.query(`SHOW COLUMNS FROM likes LIKE '${col}'`))[0].length > 0;
  const hasIndex = async (name) => (await connection.query(`SHOW INDEX FROM likes WHERE Key_name = '${name}'`))[0].length > 0;

  if (!(await hasColumn('post_id'))) {
    await connection.query(`ALTER TABLE likes ADD COLUMN post_id VARCHAR(64) DEFAULT NULL AFTER id`);
    console.log('✅ Added likes.post_id (existing likes keep post_id = NULL)');
  }
  if (!(await hasColumn('user_id'))) {
    await connection.query(`ALTER TABLE likes ADD COLUMN user_id INT DEFAULT NULL AFTER post_id`);
    console.log('✅ Added likes.user_id (existing anonymous likes keep user_id = NULL)');
  }
  const [[machineCol]] = await connection.query(`SHOW COLUMNS FROM likes LIKE 'machine_id'`);
  if (machineCol && machineCol.Null === 'NO') {
    await connection.query(`ALTER TABLE likes MODIFY machine_id VARCHAR(128) DEFAULT NULL`);
  }
  // The makers table and like emails are gone: remove what older databases still have of them
  await connection.query('DROP TABLE IF EXISTS email_log');
  const [makerFks] = await connection.query(
    `SELECT CONSTRAINT_NAME AS name FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'likes' AND REFERENCED_TABLE_NAME = 'makers'`,
    [DB_NAME]
  );
  for (const { name } of makerFks) await connection.query(`ALTER TABLE likes DROP FOREIGN KEY \`${name}\``);
  if (!(await hasIndex('idx_user'))) {
    await connection.query(`ALTER TABLE likes ADD KEY idx_user (user_id)`);
  }
  for (const oldKey of ['unique_like', 'unique_post_like']) {
    if (await hasIndex(oldKey)) {
      await connection.query(`ALTER TABLE likes DROP INDEX ${oldKey}`);
      console.log(`✅ Dropped old unique key ${oldKey}`);
    }
  }
  if (await hasColumn('maker_id')) {
    await connection.query('ALTER TABLE likes DROP COLUMN maker_id');
    console.log('✅ Dropped likes.maker_id');
  }
  await connection.query('DROP TABLE IF EXISTS makers');
  if (!(await hasIndex('unique_user_like'))) {
    await connection.query(`ALTER TABLE likes ADD UNIQUE KEY unique_user_like (post_id, user_id)`);
  }
  const [userFk] = await connection.query(
    `SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'likes' AND CONSTRAINT_NAME = 'fk_likes_user'`,
    [DB_NAME]
  );
  if (userFk.length === 0) {
    await connection.query(`ALTER TABLE likes ADD CONSTRAINT fk_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`);
  }
  console.log('✅ Table "likes" ensured (one like per user per post)');

  await connection.end();
  console.log('\n🎉 Database initialization complete!');
  console.log(`   Database: ${DB_NAME}`);
  console.log(`   Tables: users, likes`);
}

initDatabase().catch((err) => {
  console.error('❌ Database initialization failed:', err.message);
  process.exit(1);
});
