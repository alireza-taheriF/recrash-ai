import "./style.css";
export const metadata = {
  metadataBase:new URL("https://recrash-ai.vercel.app"),
  title: "ReCrash AI • Collision reconstruction",
  description: "Reconstruct the moment. Understand the impact.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
