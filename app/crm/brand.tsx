import Image from 'next/image';

export function CrmBrand() {
  return (
    <span className="crm-brand">
      <Image src="/images/NomaSoftLogo.png" alt="" width={28} height={28} />
      <span>NomaSoft</span>
    </span>
  );
}
