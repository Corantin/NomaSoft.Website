import Image from 'next/image';

export function CrmBrand() {
  return (
    <a href="/" className="crm-brand" aria-label="NomaSoft home">
      <Image src="/images/NomaSoftLogo.png" alt="" width={28} height={28} />
      <span>NomaSoft</span>
    </a>
  );
}
