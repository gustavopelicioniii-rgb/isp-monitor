require('dotenv').config();
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, '..', 'database');
const DB_PATH = path.join(DB_DIR, 'clients.db');

async function setupDatabase() {
  console.log('🔧 Configurando banco de dados...');
  
  // Criar diretório se não existir
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
    console.log('📁 Diretório database/ criado');
  }
  
  // Criar banco
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  
  console.log('📊 Criando tabelas...');
  
  // Tabela de clientes
  db.exec(`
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
    )
  `);
  
  // Tabela de eventos
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER,
      type TEXT NOT NULL,
      details TEXT,
      equipment TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (client_id) REFERENCES clients(id)
    )
  `);
  
  // Tabela de mensagens
  db.exec(`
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
    )
  `);
  
  // Índices
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_clients_ip ON clients(ip);
    CREATE INDEX IF NOT EXISTS idx_clients_mac ON clients(mac);
    CREATE INDEX IF NOT EXISTS idx_clients_serial ON clients(serial);
    CREATE INDEX IF NOT EXISTS idx_clients_phone ON clients(phone);
    CREATE INDEX IF NOT EXISTS idx_events_client ON events(client_id);
  `);
  
  console.log('✅ Banco de dados configurado com sucesso!');
  console.log(`📍 Localização: ${DB_PATH}`);
  
  // Inserir cliente de exemplo
  console.log('\n📝 Inserindo cliente de exemplo...');
  
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO clients (name, phone, ip, mac, address, plan)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  
  const result = insertStmt.run(
    'Cliente Teste',
    '5511999999999',
    '192.168.1.100',
    'aa:bb:cc:dd:ee:ff',
    'Rua Exemplo, 123 - Centro',
    '200MB'
  );
  
  if (result.changes > 0) {
    console.log('✅ Cliente de exemplo inserido!');
    console.log('   Nome: Cliente Teste');
    console.log('   Telefone: 5511999999999');
    console.log('   IP: 192.168.1.100');
  } else {
    console.log('ℹ️  Cliente de exemplo já existia');
  }
  
  db.close();
  
  console.log('\n🎉 Configuração concluída!');
  console.log('\n📌 Próximos passos:');
  console.log('   1. Copie .env.example para .env');
  console.log('   2. Configure as credenciais do WhatsApp');
  console.log('   3. Adicione seus clientes via API ou langsung');
  console.log('   4. Configure os webhooks nas suas OLTs/MikroTiks');
  console.log('   5. Execute: npm start');
}

setupDatabase().catch(console.error);
