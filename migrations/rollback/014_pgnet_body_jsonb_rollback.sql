-- Retour arrière de la migration 014 : remet l'ancienne version de send_email_via_worker (corps en TEXTE).
-- ATTENTION : cette version est celle qui NE FONCTIONNE PAS avec le pg_net actuel (aucun e-mail ne part).
-- À n'utiliser que pour revenir à l'état exact d'avant la 014.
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
    )::text
  );

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Erreur envoi email (%) à % : %', email_type, recipient, SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION send_email_via_worker(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
