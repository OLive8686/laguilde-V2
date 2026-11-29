-- Retour arrière de la migration 021 : rend à « anon » les droits tels que relevés le 29/11/2026
-- (par défaut Supabase ; la RLS reste la seule barrière). « profiles » : pas d'UPDATE, comme avant.
GRANT INSERT, UPDATE, DELETE ON TABLE
  public.config, public.programme, public.inscriptions, public.accompagnants,
  public.creneaux_benevoles, public.benevoles, public.presences,
  public.repas, public.audit_log, public.animations, public.restauration
TO anon;

GRANT INSERT, DELETE ON TABLE public.profiles TO anon;
