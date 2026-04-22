const request = require('supertest');
const { buildApp, initDatabase, createPool, createRedisClient } = require('../src/app');

let app;
let pool;
let redisClient;

beforeAll(async () => {
  pool = createPool();
  redisClient = createRedisClient();
  await redisClient.connect();
  await initDatabase(pool);

  app = buildApp({ pool, redisClient });
});

beforeEach(async () => {
  // Base propre avant chaque test
  await pool.query('TRUNCATE TABLE users RESTART IDENTITY CASCADE');
  await redisClient.flushAll();
});

afterAll(async () => {
  await redisClient.quit();
  await pool.end();
});

describe('GET /health', () => {
  it('retourne 200 et status OK quand DB + Redis sont up', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('OK');
    expect(res.body.database).toBe('connected');
    expect(res.body.cache).toBe('connected');
  });
});

describe('GET /', () => {
  it('expose la liste des endpoints', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('User API Stack');
    expect(res.body.endpoints).toBeDefined();
  });
});

describe('POST /api/users', () => {
  it('crée un utilisateur valide', async () => {
    const res = await request(app)
      .post('/api/users')
      .send({ name: 'Alice', email: 'alice@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.name).toBe('Alice');
    expect(res.body.email).toBe('alice@example.com');
  });

  it('retourne 400 si name manquant', async () => {
    const res = await request(app)
      .post('/api/users')
      .send({ email: 'noname@example.com' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/required/i);
  });

  it('retourne 400 si email manquant', async () => {
    const res = await request(app)
      .post('/api/users')
      .send({ name: 'NoEmail' });

    expect(res.status).toBe(400);
  });

  it('retourne 409 si email déjà existant', async () => {
    await request(app).post('/api/users').send({ name: 'Bob', email: 'bob@example.com' });
    const res = await request(app)
      .post('/api/users')
      .send({ name: 'Bob2', email: 'bob@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });
});

describe('GET /api/users', () => {
  it('retourne une liste vide quand la table est vide', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('retourne la liste des utilisateurs créés', async () => {
    await request(app).post('/api/users').send({ name: 'Alice', email: 'alice@example.com' });
    await request(app).post('/api/users').send({ name: 'Bob', email: 'bob@example.com' });

    const res = await request(app).get('/api/users');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0].name).toBe('Alice');
    expect(res.body[1].name).toBe('Bob');
  });

  it('utilise le cache Redis au 2ème appel (Cache HIT)', async () => {
    await request(app).post('/api/users').send({ name: 'Alice', email: 'alice@example.com' });

    // 1er appel : Cache MISS -> DB
    await request(app).get('/api/users');

    // La clé doit désormais exister dans Redis
    const cached = await redisClient.get('users:all');
    expect(cached).not.toBeNull();
    const parsed = JSON.parse(cached);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].name).toBe('Alice');
  });

  it('invalide le cache après un POST', async () => {
    await request(app).post('/api/users').send({ name: 'Alice', email: 'alice@example.com' });
    await request(app).get('/api/users'); // remplit le cache

    expect(await redisClient.get('users:all')).not.toBeNull();

    await request(app).post('/api/users').send({ name: 'Bob', email: 'bob@example.com' });

    // Le cache doit avoir été invalidé
    expect(await redisClient.get('users:all')).toBeNull();
  });
});

describe('GET /api/users/:id', () => {
  it('retourne un utilisateur existant', async () => {
    const created = await request(app)
      .post('/api/users')
      .send({ name: 'Charlie', email: 'charlie@example.com' });

    const res = await request(app).get(`/api/users/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('charlie@example.com');
  });

  it('retourne 404 si utilisateur inexistant', async () => {
    const res = await request(app).get('/api/users/99999');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });
});

describe('DELETE /api/users/:id', () => {
  it('supprime un utilisateur existant', async () => {
    const created = await request(app)
      .post('/api/users')
      .send({ name: 'ToDelete', email: 'del@example.com' });

    const res = await request(app).delete(`/api/users/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('del@example.com');

    const check = await request(app).get(`/api/users/${created.body.id}`);
    expect(check.status).toBe(404);
  });

  it('retourne 404 si utilisateur inexistant', async () => {
    const res = await request(app).delete('/api/users/99999');
    expect(res.status).toBe(404);
  });
});
