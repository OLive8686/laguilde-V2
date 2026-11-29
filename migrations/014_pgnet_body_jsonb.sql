-- =============================================================================
-- MIGRATION 014 — Réparation de l'envoi des e-mails : le corps de l'appel pg_net doit être du JSONB
-- =============================================================================
-- SYMPTÔME (journal Postgres du 29/11/2026, 06:59:44) :
--   « Erreur envoi email (recap) … : function net.http_post(url => text, headers => jsonb, body => text) does not exist »
-- CAUSE : send_email_via_worker() passait le corps de la requête à net.http_post() sous forme de TEXTE
-- (« ...::text »). L'extension pg_net installée n'accepte que du JSONB pour ce paramètre : la fonction n'existe
-- donc pas avec ces types, l'appel échoue, et l'erreur est volontairement avalée (un e-mail ne doit jamais faire
-- échouer l'opération principale). Résultat : AUCUN e-mail ne partait, et le site affichait quand même « envoyé ».
-- Cette version de la fonction venait de la migration 001 et du fichier email-triggers.sql, qui avaient tous deux ce « ::text ».
--
-- CORRECTIF : on passe le corps en JSONB tel quel (pg_net le convertit lui-même en JSON dans la requête).
-- Rien d'autre ne change : mêmes paramètres, mêmes droits (SECURITY DEFINER, search_path figé, aucun droit pour
-- anon/authenticated), même secret lu dans Vault, même comportement « ne jamais bloquer l'opération principale ».
--
-- À lancer dans Supabase SQL Editor, une seule fois. Rejouable : oui.
-- TEST APRÈS APPLICATION : Mes inscriptions → « Recevoir par email le détail de mes inscriptions » (attendre 2 minutes
-- après un précédent envoi : limite d'un récap par adresse toutes les 2 minutes), puis regarder la boîte de réception.
-- Retour arrière : migrations/rollback/014_pgnet_body_jsonb_rollback.sql
-- =============================================================================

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

-- Droits : inchangés (la fonction attache elle-même le secret : aucun appel direct depuis l'API)
REVOKE ALL ON FUNCTION send_email_via_worker(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
