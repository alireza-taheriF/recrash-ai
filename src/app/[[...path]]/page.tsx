import App from "../../App";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  return <App route={(await params).path?.join("/") || ""} />;
}
