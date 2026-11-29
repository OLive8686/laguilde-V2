-- Retour arrière de la migration 018 : supprime les 4 fonctions admin et remet send_email_via_worker telle qu'en 014
-- (sans la règle qui ignore les adresses « @sans-compte.invalid »). Les inscriptions déjà créées avec une adresse
-- factice restent en base (elles apparaissent normalement) ; sans la règle, un e-mail leur serait tenté puis échouerait
-- silencieusement (avertissement dans les journaux, aucune panne).
DROP FUNCTION IF EXISTS public.admin_inscrire_joueur(text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.admin_deplacer_inscription(integer, text, text);
DROP FUNCTION IF EXISTS public.admin_annuler_inscription(integer);
DROP FUNCTION IF EXISTS public.admin_modifier_table(text, text, text, text, text, text);

CREATE OR REPLACE FUNCTION send_email_via_worker(
  email_type TEXT,
  recipient  TEXT,
  payload    JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF recipient IS NULL OR recipient = '' OR position('@' IN recipient) = 0 THEN
    RAISE NOTICE 'Email invalide ignoré : %', COALESCE(recipient, 'NULL');
    RETURN;
  END IF;

  PERFORM net.http_post(
    url     := get_email_worker_url(),
    headers := jsonb_build_object(
      'Content-Type',      'application/json',
      'X-Webhook-Secret',  get_webhook_secret()
    ),
    body    := jsonb_build_object(
      'type', email_type,
      'to',   recipient,
      'data', payload
    )
  );

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Erreur envoi email (%) à % : %', email_type, recipient, SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION send_email_via_worker(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
