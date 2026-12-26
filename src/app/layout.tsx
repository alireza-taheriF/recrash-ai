import "./style.css";
export const metadata = {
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
