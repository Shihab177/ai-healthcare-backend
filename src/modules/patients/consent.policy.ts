import { AI_CONSENT_PURPOSE, AI_CONSENT_VERSION } from '../ai/ai.policy.js';

/**
 * Every consent a patient can give, with the version of the text the app
 * shows. Bump a version when its text changes: patients then see
 * `upToDate: false` and are asked again.
 */
export const TERMS_PURPOSE = 'TERMS_AND_PRIVACY';
export const TERMS_VERSION = '2026-12-v1';

export interface ConsentPurposeInfo {
  purpose: string;
  version: string;
  /** Needed to use the app at all. */
  required: boolean;
  /** Can be withdrawn here. Required consents end only with account deletion. */
  revocable: boolean;
  description: string;
}

export const CONSENT_PURPOSES: readonly ConsentPurposeInfo[] = [
  {
    purpose: TERMS_PURPOSE,
    version: TERMS_VERSION,
    required: true,
    revocable: false,
    description: 'Terms of service and privacy policy',
  },
  {
    purpose: AI_CONSENT_PURPOSE,
    version: AI_CONSENT_VERSION,
    required: false,
    revocable: true,
    description: 'Use of the AI health information assistant',
  },
];

export const CONSENT_PURPOSE_NAMES = CONSENT_PURPOSES.map((p) => p.purpose) as [string, ...string[]];

export function purposeInfo(purpose: string): ConsentPurposeInfo | undefined {
  return CONSENT_PURPOSES.find((p) => p.purpose === purpose);
}

interface ConsentRowLike {
  id: string;
  purpose: string;
  status: 'GRANTED' | 'REVOKED';
  version: string | null;
  grantedAt: Date;
  revokedAt: Date | null;
}

/** Current state of each purpose from a patient's consent rows (any order). */
export function consentState(rows: ConsentRowLike[]) {
  return CONSENT_PURPOSES.map(({ version, ...info }) => {
    const current = rows
      .filter((r) => r.purpose === info.purpose && r.status === 'GRANTED')
      .sort((a, b) => b.grantedAt.getTime() - a.grantedAt.getTime())[0];
    return {
      ...info,
      currentVersion: version,
      granted: !!current,
      grantedVersion: current?.version ?? null,
      upToDate: !!current && current.version === version,
      grantedAt: current?.grantedAt ?? null,
      consentId: current?.id ?? null,
    };
  });
}
