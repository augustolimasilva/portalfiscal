import { AcceptInviteForm } from './accept-invite-form';

type ConvitePageProps = {
  params: Promise<{ token: string }>;
};

export default async function ConvitePage({ params }: ConvitePageProps) {
  const { token } = await params;
  return <AcceptInviteForm token={token} />;
}
