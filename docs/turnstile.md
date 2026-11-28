# Cloudflare Turnstile : formulaire de réservation

Le formulaire de réservation (`src/components/BookingConfigurator.tsx`) est protégé par un widget Turnstile existant. Le token est vérifié côté serveur par la Pages Function `functions/api/reserve.ts` avant l'envoi de l'email.

Flux : navigateur → `POST /api/reserve` → `siteverify` Cloudflare. Le navigateur n'appelle jamais `siteverify`.

## Clés

| Élément | Où | Public ? |
|---|---|---|
| Site key `0x4AAAAAADR24rioG3oDiBjg` | Code front (`DEFAULT_TURNSTILE_SITE_KEY`), surchargeable au build par `PUBLIC_TURNSTILE_SITE_KEY` | Oui, par conception |
| Secret key | Variable chiffrée Cloudflare Pages `TURNSTILE_SECRET_KEY` | **Non. Ne jamais la committer.** |

## Configurer le secret (Cloudflare Pages)

1. Récupérer la secret key : Dashboard Cloudflare → Turnstile → widget → Settings.
2. Dashboard → Workers & Pages → projet Pages → Settings → Variables and Secrets.
3. Ajouter, pour l'environnement **Production** :
   - `TURNSTILE_SECRET_KEY` : type **Secret** (chiffré), valeur = secret key.
   - `TURNSTILE_HOSTNAMES` (optionnel) : liste séparée par des virgules des hostnames acceptés. Par défaut : `www.location-maison-mer.fr,location-maison-mer.fr`.
4. Redéployer pour que la Function lise la nouvelle valeur.

Alternative en ligne de commande, la valeur étant lue sur l'entrée standard :

```sh
npx wrangler pages secret put TURNSTILE_SECRET_KEY --project-name <projet-pages>
```

Les deploys de preview (`*.pages.dev`) sont refusés tant que leur hostname n'est pas ajouté au widget (Dashboard Turnstile → Hostname Management) et à `TURNSTILE_HOSTNAMES` de l'environnement Preview. Ne pas mettre `localhost` en production.

## Règles de validation serveur

La requête est refusée (403) si :

- le token est absent, vide ou dépasse 2048 caractères ;
- `siteverify` répond en erreur HTTP, dépasse 10 s, ou renvoie `success !== true` ;
- `action` différent de `reserve` ;
- `hostname` hors de la liste autorisée.

Si `TURNSTILE_SECRET_KEY` est absent, l'endpoint répond 500 (échec fermé, aucun secret de test par défaut).

Côté client, le widget est réinitialisé après chaque envoi : un token n'est valable qu'une fois.

## Développement local

Utiliser les clés de test Cloudflare (documentation Turnstile → Testing) :

```sh
# .env (ignoré par git)
PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
# .dev.vars (wrangler pages dev) — ne pas committer
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
TURNSTILE_HOSTNAMES=localhost
```

## Vérification après déploiement

1. Diagnostic du secret : un `siteverify` avec un token factice doit renvoyer `invalid-input-response`, pas `invalid-input-secret`.
2. Une réservation réelle passe (200).
3. Rejouer le même token renvoie 403.
