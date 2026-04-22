# TP Séance 6 - User API Stack

API REST multi-conteneurs avec **Node.js + Express**, **PostgreSQL** et cache **Redis**, orchestrée avec **Docker Compose** et exposée derrière **Nginx**.

## Architecture

```
┌──────────┐      ┌──────────────┐
│  Nginx   │ ───► │  USER API    │ (Node.js + Express)
│  :80     │      │  :3000       │
└──────────┘      └──────┬───────┘
                         │
                 ┌───────┴───────┐
                 ▼               ▼
           ┌──────────┐    ┌──────────┐
           │PostgreSQL│    │  Redis   │
           │  :5432   │    │  :6379   │
           └──────────┘    └──────────┘
```

## Structure du projet

```
user-api-stack/
├── .github/workflows/
│   └── ci.yml            # Pipeline CI/CD (GitHub Actions)
├── src/
│   └── app.js            # Application Express (exportée, testable)
├── tests/
│   └── api.test.js       # Tests d'intégration (Jest + supertest)
├── docker-compose.yml    # Orchestration des 4 services
├── Dockerfile            # Image multi-stage de l'API (bonus)
├── nginx.conf            # Configuration reverse proxy
├── .dockerignore
├── .eslintrc.json
├── .env                  # Variables d'environnement
├── package.json
├── server.js             # Point d'entrée (boot Express + shutdown)
└── README.md
```

## Démarrage rapide

```powershell
# 1. Build et démarrage de toute la stack
docker-compose up --build -d

# 2. Vérifier que les 4 services sont UP
docker-compose ps

# 3. Suivre les logs
docker-compose logs -f api
```

## Endpoints API

| Méthode  | URL                  | Description                           |
|----------|----------------------|---------------------------------------|
| GET      | `/`                  | Info API                              |
| GET      | `/health`            | Health check (DB + Redis)             |
| GET      | `/api/users`         | Liste des utilisateurs (cache Redis)  |
| GET      | `/api/users/:id`     | Utilisateur par ID                    |
| POST     | `/api/users`         | Création (invalide le cache)          |
| DELETE   | `/api/users/:id`     | Suppression (invalide le cache)       |

## Tests

### Health check

```powershell
curl http://localhost:3000/health
# {"status":"OK","database":"connected","cache":"connected",...}
```

### Créer des utilisateurs

```powershell
curl -X POST http://localhost:3000/api/users `
  -H "Content-Type: application/json" `
  -d '{\"name\":\"Alice\",\"email\":\"alice@example.com\"}'

curl -X POST http://localhost:3000/api/users `
  -H "Content-Type: application/json" `
  -d '{\"name\":\"Bob\",\"email\":\"bob@example.com\"}'

curl -X POST http://localhost:3000/api/users `
  -H "Content-Type: application/json" `
  -d '{\"name\":\"Charlie\",\"email\":\"charlie@example.com\"}'
```

### Tester le cache Redis

```powershell
# 1er appel -> Cache MISS (query DB)
curl http://localhost:3000/api/users
docker-compose logs api | Select-Object -Last 5

# 2ème appel -> Cache HIT (Redis)
curl http://localhost:3000/api/users
docker-compose logs api | Select-Object -Last 5

# Après 60s (TTL expiré) -> Cache MISS à nouveau
Start-Sleep -Seconds 60
curl http://localhost:3000/api/users
```

### Se connecter à PostgreSQL

```powershell
docker-compose exec database psql -U apiuser -d userdb
# \dt                 -- lister les tables
# SELECT * FROM users;
# \q                  -- quitter
```

### Tester la persistance

```powershell
# Arrêt sans suppression des volumes
docker-compose down
docker-compose up -d
Start-Sleep -Seconds 5
curl http://localhost:3000/api/users   # données toujours présentes

# Arrêt avec suppression des volumes
docker-compose down -v
docker-compose up -d
Start-Sleep -Seconds 5
curl http://localhost:3000/api/users   # [] (vide)
```

## Commandes utiles

```powershell
docker-compose ps             # État des services
docker-compose top            # Processus de chaque conteneur
docker stats                  # Ressources en temps réel
docker volume ls              # Lister les volumes
docker network ls             # Lister les réseaux

docker volume inspect user-api-stack_postgres-data
docker network inspect user-api-stack_app-network
```

## Arrêt et nettoyage

```powershell
docker-compose stop           # Arrêter les services
docker-compose down           # Supprimer les conteneurs
docker-compose down -v        # Supprimer conteneurs + volumes
docker system prune -a --volumes   # Nettoyage complet (optionnel)
```

## Tests

Les tests utilisent **Jest + supertest** contre une vraie base PostgreSQL et un vrai Redis (tests d'intégration).

### Lancer les tests en local (via la stack Docker)

```powershell
# 1. Démarrer uniquement DB + cache
docker-compose up -d database cache

# 2. Installer les dépendances
npm install

# 3. Exporter les variables d'environnement
$env:DATABASE_URL = "postgresql://apiuser:secret123@localhost:5432/userdb"
$env:REDIS_URL    = "redis://localhost:6379"

# 4. Lancer les tests
npm test

# Avec couverture
npm run test:ci
```

### Ce qui est testé

- `GET /health` : DB + Redis connectés
- `POST /api/users` : création, validation (400), doublon email (409)
- `GET /api/users` : liste, mise en cache Redis, invalidation après POST
- `GET /api/users/:id` : récupération + 404
- `DELETE /api/users/:id` : suppression + 404

## Pipeline CI/CD (GitHub Actions)

Fichier : `.github/workflows/ci.yml`

La pipeline s'exécute sur chaque `push` vers `main`/`develop` et sur les pull requests. Elle comporte 5 jobs :

| Job         | Description                                                     |
|-------------|-----------------------------------------------------------------|
| `lint`      | ESLint sur le code source                                       |
| `test`      | Jest + supertest avec **services Postgres et Redis éphémères**  |
| `build`     | Build de l'image Docker multi-stage + test `/health` sur le conteneur |
| `security`  | `npm audit` + scan **Trivy** (HIGH/CRITICAL)                    |
| `deploy`    | Push de l'image sur **GHCR** (uniquement sur `main`)            |

### Services éphémères pour les tests CI

GitHub Actions lance automatiquement des conteneurs Postgres 15 et Redis 7 (via la clé `services:`) avec healthchecks. Les tests Jest s'y connectent via `DATABASE_URL` / `REDIS_URL`.

### Déclenchement manuel

La pipeline peut aussi être lancée manuellement via l'onglet **Actions → CI/CD Pipeline → Run workflow** (grâce à `workflow_dispatch`).

## Bonus implémentés

- **Multi-stage Dockerfile** : stage `deps` pour les dépendances, stage `runtime` minimal pour l'exécution.
- **Utilisateur non-root** (`appuser`) dans le conteneur.
- **tini** comme init pour une gestion propre des signaux (SIGTERM).
- **Health checks** sur les 3 services applicatifs (DB, cache, API).
- **Nginx** en reverse proxy (4ème service).
- **Arrêt gracieux** des connexions PG / Redis via `SIGTERM`.
- **Tests automatisés** (Jest + supertest) couvrant tous les endpoints et le comportement du cache.
- **Pipeline CI/CD GitHub Actions** avec lint, tests, build, scan de sécurité (Trivy) et déploiement GHCR.

## Variables d'environnement (`.env`)

| Variable        | Valeur par défaut | Description            |
|-----------------|-------------------|------------------------|
| `DB_USER`       | `apiuser`         | Utilisateur PostgreSQL |
| `DB_PASSWORD`   | `secret123`       | Mot de passe           |
| `DB_NAME`       | `userdb`          | Nom de la base         |
| `API_PORT`      | `3000`            | Port exposé par l'API  |
| `NODE_ENV`      | `production`      | Environnement Node.js  |
