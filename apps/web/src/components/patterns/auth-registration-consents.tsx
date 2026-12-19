import { Link } from 'react-router-dom';

import { copy } from '../../copy';
import { Checkbox } from '../ui/checkbox';

/** Explicit caller declarations; persistence and operator documents are configured separately. */
export function AuthRegistrationConsents({
  idPrefix,
  acceptTerms,
  acceptPrivacy,
  onTermsChange,
  onPrivacyChange,
  disabled = false,
}: {
  idPrefix: string;
  acceptTerms: boolean;
  acceptPrivacy: boolean;
  onTermsChange: (accepted: boolean) => void;
  onPrivacyChange: (accepted: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 text-sm leading-5">
        <Checkbox className="mt-0.5" id={`${idPrefix}-terms`} required checked={acceptTerms} disabled={disabled} onCheckedChange={(value) => onTermsChange(value === true)} />
        <label htmlFor={`${idPrefix}-terms`}>
          {copy.auth.acceptTermsPrefix}{' '}
          <Link className="underline" to="/auth/terms" target="_blank" rel="noopener noreferrer">{copy.auth.terms}</Link>
        </label>
      </div>
      <div className="flex items-start gap-2 text-sm leading-5">
        <Checkbox className="mt-0.5" id={`${idPrefix}-consent`} required checked={acceptPrivacy} disabled={disabled} onCheckedChange={(value) => onPrivacyChange(value === true)} />
        <label htmlFor={`${idPrefix}-consent`}>
          {copy.auth.acceptConsentPrefix}{' '}
          <Link className="underline" to="/auth/consent" target="_blank" rel="noopener noreferrer">{copy.auth.consent}</Link>
        </label>
      </div>
    </div>
  );
}
