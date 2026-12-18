# Sync service

Mise's optional sync uses a free Supabase project (`mise`, ref `kjynsocpamzcrrrnihfu`).
There are no user accounts: phones that share a private 16-character code share a kitchen.
The table `kitchens` is closed to the public; the app only calls three functions,
`kitchen_get`, `kitchen_put` and `kitchen_delete`, which find a kitchen by a hash of its code.
The free plan pauses a project after a week with no requests; restore it from the Supabase dashboard.
