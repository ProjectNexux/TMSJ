import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CompanyIdentityBar, CompanySubNav } from "@/components/company-subnav";
import { getCompanyById } from "@/lib/queries";
import { getCurrentUser, modulePageGuard } from "@/lib/session";

export default async function CompanyLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  // Garde posée UNE fois dans le layout : couvre toutes les pages /societes/[id]/…
  await modulePageGuard("exploitation");
  const { id } = await params;
  const company = await getCompanyById(id);
  if (!company) notFound();
  const user = await getCurrentUser();

  return (
    <div className="company-scope">
      <div className="company-scope-header">
        <CompanyIdentityBar
          name={company.name}
          color={company.color}
          legalName={company.legal_name}
          notes={company.notes}
        />
        <CompanySubNav companyId={id} canSeeFinance={user?.can_see_finance ?? false} />
      </div>
      {children}
    </div>
  );
}
