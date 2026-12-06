ALTER TABLE shop.reseller_documents
  ADD COLUMN read_claim uuid,
  ADD COLUMN read_claim_expires_at timestamptz,
  ADD CONSTRAINT reseller_documents_read_claim_pair CHECK (
    (read_claim IS NULL) = (read_claim_expires_at IS NULL)
  );
