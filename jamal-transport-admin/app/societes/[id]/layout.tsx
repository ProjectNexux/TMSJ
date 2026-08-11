import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CompanyIdentityBar, CompanySubNav } from "@/components/company-subnav";
import { getCompanyById } from "@/lib/queries";

export default async function CompanyLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const company = await getCompanyById(id);
  if (!company) notFound();

  return (
    <div className="company-scope">
      <div className="company-scope-header">
        <CompanyIdentityBar
          name={company.name}
          color={company.color}
          legalName={company.legal_name}
          notes={company.notes}
        />
        <CompanySubNav companyId={id} />
      </div>
      {children}
    </div>
  );
}
