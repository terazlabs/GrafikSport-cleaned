import { ImageResponse } from "next/og";

// The browser-tab icon: a white "G" on the brand green (`--color-brand`),
// drawn in code so there's no image file to keep in sync. A placeholder until
// there is a real logo.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#0b6e4f",
        color: "#ffffff",
        fontSize: 20,
        fontWeight: 700,
        borderRadius: 6,
      }}
    >
      G
    </div>,
    size,
  );
}
