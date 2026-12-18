using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;

public static class IconGenerator
{
    public static int Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("Usage: IconGenerator.exe <output.ico> [optional-copy.ico]");
            return 1;
        }

        int[] sizes = new int[] { 16, 32, 48, 256 };
        List<byte[]> pngFrames = new List<byte[]>();

        foreach (int sz in sizes)
        {
            using (Bitmap bmp = RenderBrandBitmap(sz))
            using (MemoryStream ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Png);
                pngFrames.Add(ms.ToArray());
            }
        }

        byte[] icoBytes = PackIco(sizes, pngFrames);
        foreach (string outPath in args)
        {
            if (string.IsNullOrWhiteSpace(outPath)) continue;
            string dir = Path.GetDirectoryName(Path.GetFullPath(outPath));
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            File.WriteAllBytes(outPath, icoBytes);
        }
        return 0;
    }

    private static Bitmap RenderBrandBitmap(int size)
    {
        Bitmap bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            g.Clear(Color.Transparent);

            float pad = size <= 16 ? 0.5f : size * 0.04f;
            float rectSize = size - pad * 2f;
            float radius = rectSize * 0.26f;
            RectangleF rect = new RectangleF(pad, pad, rectSize, rectSize);

            using (GraphicsPath path = RoundedRect(rect, radius))
            using (LinearGradientBrush bg = new LinearGradientBrush(
                new PointF(pad, pad),
                new PointF(pad + rectSize, pad + rectSize),
                Color.FromArgb(255, 59, 130, 246),  // #3b82f6
                Color.FromArgb(255, 6, 182, 212)))  // #06b6d4
            {
                g.FillPath(bg, path);

                if (size >= 32)
                {
                    using (Pen highlight = new Pen(Color.FromArgb(55, 255, 255, 255), Math.Max(1f, size * 0.03f)))
                    {
                        g.DrawPath(highlight, path);
                    }
                }
            }

            float fontSize = size * 0.41f;
            using (Font font = new Font("Segoe UI", fontSize, FontStyle.Bold, GraphicsUnit.Pixel))
            using (StringFormat sf = new StringFormat())
            {
                sf.Alignment = StringAlignment.Center;
                sf.LineAlignment = StringAlignment.Center;
                sf.FormatFlags = StringFormatFlags.NoWrap;

                RectangleF textRect = new RectangleF(0, size * 0.02f, size, size);
                if (size >= 32)
                {
                    RectangleF shadowRect = new RectangleF(0, size * 0.045f, size, size);
                    using (SolidBrush shadow = new SolidBrush(Color.FromArgb(65, 11, 17, 32)))
                    {
                        g.DrawString("KP", font, shadow, shadowRect, sf);
                    }
                }
                using (SolidBrush white = new SolidBrush(Color.White))
                {
                    g.DrawString("KP", font, white, textRect, sf);
                }
            }
        }
        return bmp;
    }

    private static GraphicsPath RoundedRect(RectangleF bounds, float radius)
    {
        float d = radius * 2f;
        GraphicsPath path = new GraphicsPath();
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static byte[] PackIco(int[] sizes, List<byte[]> frames)
    {
        using (MemoryStream ms = new MemoryStream())
        using (BinaryWriter bw = new BinaryWriter(ms))
        {
            bw.Write((ushort)0); // Reserved
            bw.Write((ushort)1); // Type: 1 = ICO
            bw.Write((ushort)frames.Count);

            int offset = 6 + (16 * frames.Count);
            for (int i = 0; i < frames.Count; i++)
            {
                int sz = sizes[i];
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)(sz >= 256 ? 0 : sz));
                bw.Write((byte)0);   // Palette
                bw.Write((byte)0);   // Reserved
                bw.Write((ushort)1); // Color planes
                bw.Write((ushort)32);// Bits per pixel
                bw.Write((uint)frames[i].Length);
                bw.Write((uint)offset);
                offset += frames[i].Length;
            }

            for (int i = 0; i < frames.Count; i++)
            {
                bw.Write(frames[i]);
            }
            return ms.ToArray();
        }
    }
}
