'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { signCopyFor } from './signCopy';
import SignaturePad, { type SignaturePadHandle } from '@/components/admin/SignaturePad';
import { getPublicAgreement, signAgreement, agreementFileUrl, type PublicAgreementDto } from '@/lib/agreementApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Status = 'loading' | 'ready' | 'invalid' | 'cancelled' | 'deactivated' | 'done';

export default function SignPageClient() {
  const token = useSearchParams().get('token') ?? '';
  const params = useParams<{ lang?: string }>();
  const t = signCopyFor(params?.lang);
  const padRef = useRef<SignaturePadHandle>(null);
  const [agreement, setAgreement] = useState<PublicAgreementDto | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fileKey, setFileKey] = useState(0);

  useEffect(() => {
    getPublicAgreement(token).then((a) => {
      if (!a) { setStatus('invalid'); return; }
      setAgreement(a);
      if (!a.active) setStatus('deactivated');
      else if (a.status === 'Cancelled') setStatus('cancelled');
      else if (a.completed) { setStatus('done'); setFileKey(Date.now()); }
      else if (a.signed) setStatus('done');
      else setStatus('ready');
    });
  }, [token]);

  async function sign() {
    setError(null);
    if (!name.trim()) { setError(t.enterName); return; }
    const signature = padRef.current?.getPng() ?? '';
    if (!signature) { setError(t.drawFirst); return; }
    setLoading(true);
    const result = await signAgreement(token, name, signature);
    setLoading(false);
    if (result.ok) {
      setStatus('done');
      // Re-fetch to learn whether everyone has now signed; refresh the preview if so.
      const a = await getPublicAgreement(token);
      if (a) { setAgreement(a); if (a.completed) setFileKey(Date.now()); }
    } else {
      setError(result.message ?? t.failed);
    }
  }

  const fileUrl = fileKey ? `${agreementFileUrl(token)}?cb=${fileKey}` : agreementFileUrl(token);

  if (status === 'loading') {
    return <div className="mx-auto max-w-2xl p-6 text-center text-muted-foreground">{t.loading}</div>;
  }

  if (status === 'invalid') {
    return (
      <div className="mx-auto max-w-2xl space-y-3 p-6">
        <h1 className="text-2xl font-semibold">{t.linkNotFound}</h1>
        <p className="text-sm text-muted-foreground">
          {t.linkInvalid}
        </p>
      </div>
    );
  }

  if (status === 'cancelled') {
    return (
      <div className="mx-auto max-w-2xl space-y-3 p-6">
        <h1 className="text-2xl font-semibold">{agreement?.title ?? t.agreement}</h1>
        <p className="text-sm text-muted-foreground">{t.cancelled}</p>
      </div>
    );
  }

  if (status === 'deactivated') {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-6">
        <h1 className="text-2xl font-semibold">{agreement?.title ?? t.agreement}</h1>
        <p className="text-sm text-muted-foreground">{t.deactivated}</p>
        {agreement?.signed && (
          <>
            <iframe title={t.document} src={fileUrl} className="h-[60vh] w-full rounded-md border" />
            {agreement.completed && (
              <Button onClick={() => window.open(fileUrl)} className="w-full">{t.download}</Button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">{agreement?.title ?? t.agreement}</h1>
      {agreement && (
        <p className="text-sm text-muted-foreground">
          {t.signedCount(agreement.signedCount, agreement.totalSigners)}
          {agreement.completed && t.complete}
        </p>
      )}

      <iframe title={t.document} src={fileUrl} className="h-[60vh] w-full rounded-md border" />

      {status === 'done' ? (
        <div className="space-y-3 rounded-xl border p-4">
          <p className="font-medium">{t.youSigned}</p>
          {agreement?.completed ? (
            <>
              <p className="text-sm text-muted-foreground">{t.everyoneSigned}</p>
              <Button onClick={() => window.open(fileUrl)} className="w-full">{t.download}</Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t.waiting}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border p-4">
          <div className="space-y-1.5">
            <Label htmlFor="signer-name">{t.fullName}</Label>
            <Input id="signer-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.fullNamePlaceholder} />
          </div>
          <div className="space-y-1.5">
            <Label>{t.signature}</Label>
            <p className="text-xs text-muted-foreground">{t.signatureHint}</p>
            <SignaturePad ref={padRef} labels={t.pad} />
          </div>
          {error && (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>
          )}
          <Button onClick={sign} disabled={loading} className="w-full">
            {loading ? t.signing : t.sign}
          </Button>
        </div>
      )}
    </div>
  );
}
