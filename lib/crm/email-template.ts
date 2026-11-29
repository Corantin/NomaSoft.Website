/** A self-contained transactional email: no remote assets or tracking pixels. */
export function signInEmail(code: string) {
  if (!/^\d{8}$/.test(code)) throw new Error('Invalid sign-in code');
  const subject = 'Your NomaSoft sign-in code';
  const text = `Your NomaSoft sign-in code is ${code}.\n\nIt expires in 10 minutes. If you did not request it, you can safely ignore this email.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#0b0a11;color:#f5f4fb;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Your code is ready. It expires in 10 minutes.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0b0a11"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px">
<tr><td style="padding:0 0 24px 4px"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="width:38px;height:38px;background:#6c5ce7;border-radius:11px;text-align:center;color:#fff;font-size:22px;font-weight:800">N</td><td style="padding-left:12px;color:#f5f4fb;font-size:18px;font-weight:800;letter-spacing:.3px">NomaSoft<span style="color:#a29bfe">.</span></td></tr></table></td></tr>
<tr><td style="background:#17151f;border:1px solid #343044;border-top:4px solid #a29bfe;border-radius:16px;padding:36px 32px">
<p style="margin:0 0 15px;color:#c6bfff;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase">A little key, just for you</p>
<h1 style="margin:0 0 14px;color:#fff;font-size:29px;line-height:1.25">Sign in to NomaSoft</h1>
<p style="margin:0;color:#cbc7d8;font-size:15px;line-height:1.7">Enter this one-time code to continue to your CRM workspace.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:27px 0 25px;background:#242033;border:1px solid #514876;border-radius:12px"><tr><td align="center" style="padding:23px 12px;color:#fff;font-family:Arial,Helvetica,sans-serif;font-size:34px;font-weight:800;letter-spacing:8px;line-height:1.2">${code}</td></tr></table>
<p style="margin:0;color:#cbc7d8;font-size:14px;line-height:1.7">This code expires in <strong style="color:#fff">10 minutes</strong>.</p>
<p style="margin:22px 0 0;padding-top:20px;border-top:1px solid #343044;color:#aaa5b8;font-size:13px;line-height:1.7">Didn't ask for a code? You can safely ignore this email. Your account stays secure.</p>
</td></tr>
<tr><td align="center" style="padding:24px 12px;color:#858097;font-size:12px;line-height:1.6">NOMASOFT · YOUR WORKSPACE, READY WHEN YOU ARE</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
