declare module "qrcode" {
  export function create(
    value: string,
    options: { errorCorrectionLevel: string },
  ): { modules: { size: number; data: Uint8Array } };
}
