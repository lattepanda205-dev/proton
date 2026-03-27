declare module '@postalsys/vmc' {
  export type VmcCertificateInfo = {
    subject?: {
      organizationName?: string;
      commonName?: string;
      [key: string]: unknown;
    };
    subjectAltName?: string[];
    validFrom?: string;
    validTo?: string;
    [key: string]: unknown;
  };

  export type VmcParseResult = {
    type?: string;
    mediaType?: string;
    hashAlgo?: string;
    hashValue?: string;
    validHash?: boolean;
    logoFile?: string;
    certificate?: VmcCertificateInfo;
  };

  export function vmc(
    pemBundle: string | Buffer,
    options?: {
      now?: Date;
      rootStore?: unknown;
    },
  ): Promise<VmcParseResult>;
}
