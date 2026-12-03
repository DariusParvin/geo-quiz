# Geo Quiz

A frontend-only geography quiz: flags, capitals and country locations. Works on phone and iPad.

**Play:** https://dariusparvin.github.io/geo-quiz/

The app lives in `docs/`, which GitHub Pages serves from `main`. Run it locally with `python3 -m http.server -d docs`. The spec is `spec.html` (not deployed).

Scores are saved to a Supabase (Postgres) leaderboard; the table, grants and security rules are in `supabase/schema.sql`. The static, backend-free version is tagged `v1-static`.
