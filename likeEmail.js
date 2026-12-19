/**
 * The "someone applauded your work" email, shared by server.js and test_mail.js so they never drift apart.
 * buildLikeEmail({ makerName, likerName, totalLikes, fromName }) → { subject, text, html }
 */
const EVENT = 'Art of Impact 2026';

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const plural = (n, one, many) => (n === 1 ? one : many);

function buildLikeEmail({ makerName, likerName, totalLikes, fromName = 'Art of Impact Gallery' }) {
  const maker = escapeHtml(makerName);
  const liker = escapeHtml(likerName);
  const likes = `${totalLikes} ${plural(totalLikes, 'like', 'likes')}`;

  const subject = `👏 ${likerName} applauded your creation at ${EVENT} (${likes})`;

  const text = [
    `Hi ${makerName},`,
    '',
    `Great news! ${likerName} just applauded your creation in the ${EVENT} virtual gallery.`,
    'Your creativity is inspiring fellow NIITians and showing how small, thoughtful choices can create a lasting impact.',
    '',
    `Your work now has ${likes}.`,
    '',
    'Keep creating amazing works of art!',
    fromName,
    '(This is an automated notification. Please do not reply.)',
  ].join('\n');

  const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background: #f8faf9; border-radius: 12px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <div style="display: inline-block; background-color: #2d6a4f; background-image: linear-gradient(135deg, #2d6a4f, #40916c); color: white; padding: 12px 28px; border-radius: 100px; font-size: 16px; font-weight: 600;">
            🎨 Art of Impact Gallery
          </div>
        </div>
        <div style="background: white; padding: 28px; border-radius: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.06);">
          <h2 style="margin: 0 0 16px; color: #1b4332; font-size: 22px;">
            ${liker} applauded your work! 👏
          </h2>
          <p style="color: #444; font-size: 15px; line-height: 1.6; margin: 0 0 20px;">
            Hi <strong>${maker}</strong>,
          </p>
          <p style="color: #444; font-size: 15px; line-height: 1.6; margin: 0 0 12px;">
            Great news! <strong>${liker}</strong> just applauded your creation in the <em>${EVENT}</em> virtual gallery.
          </p>
          <p style="color: #444; font-size: 15px; line-height: 1.6; margin: 0 0 20px;">
            Your creativity is inspiring fellow NIITians and showing how small, thoughtful choices can create a lasting impact. 🌱
          </p>
          <div style="text-align: center; background: linear-gradient(135deg, #d8f3dc, #b7e4c7); padding: 20px; border-radius: 10px; margin: 20px 0;">
            <div style="font-size: 36px; font-weight: 700; color: #1b4332;">
              ${totalLikes}
            </div>
            <div style="font-size: 13px; color: #2d6a4f; text-transform: uppercase; letter-spacing: 1px; font-weight: 600;">
              ${plural(totalLikes, 'Like on Your Work', 'Total Likes on Your Work')}
            </div>
          </div>
          <p style="color: #666; font-size: 13px; line-height: 1.5; margin: 16px 0 0; text-align: center;">
            Keep creating amazing works of art! ✨
          </p>
        </div>
        <p style="text-align: center; color: #999; font-size: 11px; margin: 16px 0 0;">
          This is an automated notification from the Art of Impact Gallery. Please do not reply to this email.
        </p>
      </div>
    `;

  return { subject, text, html };
}

module.exports = { buildLikeEmail };
