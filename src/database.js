const Database = require('better-sqlite3');
const path = require('path');
const logger = require('./logger');

const DB_PATH = path.join(__dirname, '..', 'database', 'clients.db');

let db = null;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    initializeDb();
  }
  return db;
}

function initializeDb() {
  const database = db;
  
  database.exec(`
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      ip TEXT,
      mac TEXT,
      serial TEXT,
      onu_id TEXT,
      address TEXT,
      plan TEXT,
      birthdate TEXT,
      contract_end_date TEXT,
      status TEXT DEFAULT 'up',
      last_down TEXT,
      last_up TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER,
      type TEXT NOT NULL,
      details TEXT,
      equipment TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (client_id) REFERENCES clients(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER,
      phone TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      sent_at TEXT,
      error TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (client_id) REFERENCES clients(id)
    );

    CREATE INDEX IF NOT EXISTS idx_clients_ip ON clients(ip);
    CREATE INDEX IF NOT EXISTS idx_clients_mac ON clients(mac);
    CREATE INDEX IF NOT EXISTS idx_clients_serial ON clients(serial);
    CREATE INDEX IF NOT EXISTS idx_clients_phone ON clients(phone);
    CREATE INDEX IF NOT EXISTS idx_events_client ON events(client_id);
  `);
  
  logger.info('Banco de dados inicializado');
}

function loadClients() {
  const database = getDb();
  const stmt = database.prepare('SELECT * FROM clients ORDER BY name');
  return stmt.all();
}

function findClientByIdentifier(identifier, type) {
  if (!identifier) return null;
  
  const database = getDb();
  
  // Limpar identificador
  const cleanId = identifier.trim().toLowerCase();
  
  let stmt;
  switch (type) {
    case 'ip':
      stmt = database.prepare('SELECT * FROM clients WHERE LOWER(ip) = ?');
      break;
    case 'mac':
      stmt = database.prepare('SELECT * FROM clients WHERE LOWER(mac) = ?');
      break;
    case 'serial':
      stmt = database.prepare('SELECT * FROM clients WHERE LOWER(serial) = ?');
      break;
    case 'onu_id':
      stmt = database.prepare('SELECT * FROM clients WHERE LOWER(onu_id) = ?');
      break;
    default:
      return null;
  }
  
  const result = stmt.get(cleanId);
  return result || null;
}

function getClientByPhone(phone) {
  const database = getDb();
  const cleanPhone = phone.replace(/\D/g, '');
  const stmt = database.prepare('SELECT * FROM clients WHERE REPLACE(REPLACE(REPLACE(REPLACE(phone, "-", ""), " ", ""), "(", ""), ")", "") LIKE ?');
  return stmt.get(`%${cleanPhone}%`);
}

function addClient({ name, phone, ip, mac, serial, onu_id, address, plan, birthdate, contract_end_date }) {
  const database = getDb();
  
  // Limpar phone
  const cleanPhone = phone.replace(/\D/g, '');
  
  const stmt = database.prepare(`
    INSERT INTO clients (name, phone, ip, mac, serial, onu_id, address, plan, birthdate, contract_end_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  const result = stmt.run(name, cleanPhone, ip || null, mac || null, serial || null, onu_id || null, address || null, plan || null, birthdate || null, contract_end_date || null);
  
  logger.info('Cliente inserido no banco', { id: result.lastInsertRowid, name });
  
  return { id: result.lastInsertRowid, ...{ name, phone: cleanPhone, ip, mac, serial, onu_id, address, plan, birthdate, contract_end_date } };
}

function updateClientStatus(clientId, status) {
  const database = getDb();
  const now = new Date().toISOString();
  
  let updateField = 'status = ?';
  if (status === 'down') {
    updateField += ', last_down = ?';
  } else if (status === 'up') {
    updateField += ', last_up = ?';
  }
  updateField += ', updated_at = ?';
  
  const stmt = database.prepare(`
    UPDATE clients SET ${updateField} WHERE id = ?
  `);
  
  if (status === 'down') {
    stmt.run(status, now, now, clientId);
  } else {
    stmt.run(status, now, clientId);
  }
  
  // Registrar evento
  const eventStmt = database.prepare(`
    INSERT INTO events (client_id, type, details) VALUES (?, ?, ?)
  `);
  eventStmt.run(clientId, status, now);
  
  logger.info('Status do cliente atualizado', { clientId, status });
}

function logMessage(clientId, phone, message, status, error = null) {
  const database = getDb();
  const stmt = database.prepare(`
    INSERT INTO messages (client_id, phone, message, status, sent_at, error)
    VALUES (?, ?, ?, ?, datetime('now'), ?)
  `);
  stmt.run(clientId, phone, message, status, error);
}

function getRecentEvents(clientId, limit = 10) {
  const database = getDb();
  const stmt = database.prepare(`
    SELECT * FROM events WHERE client_id = ? ORDER BY created_at DESC LIMIT ?
  `);
  return stmt.all(clientId, limit);
}

function getStats() {
  const database = getDb();
  
  const totalClients = database.prepare('SELECT COUNT(*) as count FROM clients').get().count;
  const onlineClients = database.prepare("SELECT COUNT(*) as count FROM clients WHERE status = 'up'").get().count;
  const offlineClients = database.prepare("SELECT COUNT(*) as count FROM clients WHERE status = 'down'").get().count;
  const totalEvents = database.prepare('SELECT COUNT(*) as count FROM events').get().count;
  const totalMessages = database.prepare("SELECT COUNT(*) as count FROM messages WHERE status = 'sent'").get().count;
  
  return {
    totalClients,
    onlineClients,
    offlineClients,
    totalEvents,
    totalMessages
  };
}

// Testar conexão
function testConnection() {
  try {
    const database = getDb();
    database.prepare('SELECT 1').get();
    logger.info('Conexão com banco de dados OK');
    return true;
  } catch (error) {
    logger.error('Erro no banco de dados', { error: error.message });
    return false;
  }
}

module.exports = {
  loadClients,
  findClientByIdentifier,
  getClientByPhone,
  addClient,
  updateClientStatus,
  logMessage,
  getRecentEvents,
  getStats,
  testConnection
};
