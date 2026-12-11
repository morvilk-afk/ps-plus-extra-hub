# Updating the catalog

* **Manual:** Admin → Games (add/edit; verifying requires ticking "I checked the official catalog"), Admin → Import (JSON/CSV preview with accepted/rejected/warnings, then apply).
* **Automatic:** Edge Function `catalog-update` (POST, header `x-update-secret` or an admin JWT). Schedule with `supabase/cron.example.sql`. Rate-limited to one run per minute per region.
* Flow: fetch (retry with backoff) → validate → merge (locked fields and stronger evidence win; gaps filled, nothing blanked) → detect new/changed/duplicates/missing → write `catalog_update_logs` and `catalog_changes`. Items with `applied=false` wait in Admin → Review.
* A failed provider produces a log entry only. The catalog is unchanged. No provider configured → logged as failed, nothing touched.
* Locked fields (set in the editor) are never overwritten automatically.
