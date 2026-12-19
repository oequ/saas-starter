/** Accept the current backend-owned legal versions for an authenticated smoke client. */
export async function acceptCurrentLegalDocuments(client, fail) {
  const { data: versions, error: versionsError } = await client.rpc(
    'get_current_legal_document_versions',
  );
  if (versionsError || !versions?.terms || !versions?.privacy) {
    fail(
      `get current legal versions: ${versionsError?.message ?? 'missing versions'}`,
    );
  }

  const { error: acceptanceError } = await client.rpc(
    'accept_current_legal_documents',
    {
      p_terms_version: versions.terms,
      p_privacy_version: versions.privacy,
    },
  );
  if (acceptanceError) {
    fail(`accept legal documents: ${acceptanceError.message}`);
  }
}
