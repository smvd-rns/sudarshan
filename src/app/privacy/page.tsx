import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy | Sudarshan",
  description:
    "Privacy Policy for the Sudarshan mobile app and web platform (com.iskconsudarshan.app).",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-orange-50 via-white to-orange-50/40 py-12 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl shadow-sm border border-orange-100 p-6 sm:p-10 text-slate-800">
        <div className="border-b border-orange-100 pb-6 mb-8">
          <p className="text-xs font-bold uppercase tracking-widest text-orange-600 mb-2">
            Sudarshan &bull; com.iskconsudarshan.app
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">
            Privacy Policy
          </h1>
          <p className="text-sm text-slate-500">
            Effective date: December 30, 2026
          </p>
        </div>

        <div className="space-y-7 text-sm sm:text-base leading-relaxed">
          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">1. Overview</h2>
            <p>
              This Privacy Policy explains how <strong>Sudarshan</strong> (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) collects, uses, and protects information when you use the Sudarshan Android application (package name <code>com.iskconsudarshan.app</code>) and websites (<code>https://sudarshan.edulms.co.in</code> and <code>https://sudarshan.iskconpune.com</code>).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              2. Information We Collect
            </h2>
            <p className="mb-2">
              We collect only the information needed to provide account access, community profile features, and app functionality:
            </p>
            <ul className="list-disc pl-6 space-y-1.5">
              <li>
                <strong>Account information:</strong> Name, email address, and profile photo (when you sign in with Google or create an account with email and password).
              </li>
              <li>
                <strong>Profile details:</strong> Mobile number, temple name, and center name provided in your user profile.
              </li>
              <li>
                <strong>Push notification token:</strong> A Firebase Cloud Messaging (FCM) device token used solely to deliver optional app notifications.
              </li>
              <li>
                <strong>App preferences:</strong> Curated favorites, watch-later / hear-later items, and viewing progress associated with your account.
              </li>
            </ul>
            <p className="mt-3">
              <strong>What we do NOT collect:</strong> Sudarshan does not request or collect device GPS location, contacts, SMS, call logs, camera, microphone, or personal files/photos from your device.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              3. How We Use Information
            </h2>
            <ul className="list-disc pl-6 space-y-1.5">
              <li>To authenticate your account and maintain your signed-in session.</li>
              <li>To display and manage your profile (mobile number, temple, and center details).</li>
              <li>To personalize your library features such as favorites and watch-later lists.</li>
              <li>To send relevant devotional updates and announcements via push notifications (only if you allow notifications).</li>
              <li>To maintain security, prevent misuse, and improve app reliability.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              4. Third-Party Services &amp; Embedded Content
            </h2>
            <p className="mb-2">
              Sudarshan uses the following trusted services to operate:
            </p>
            <ul className="list-disc pl-6 space-y-1.5">
              <li>
                <strong>Google Sign-In / Credential Manager:</strong> Used for secure account authentication when you choose to sign in with Google.
              </li>
              <li>
                <strong>Firebase Cloud Messaging (Google):</strong> Used to deliver push notifications to your device.
              </li>
              <li>
                <strong>YouTube Embedded Player:</strong> Devotional videos are embedded using YouTube privacy-enhanced embeds (<code>youtube-nocookie.com</code>). Playback is subject to YouTube&rsquo;s and Google&rsquo;s privacy policies.
              </li>
            </ul>
            <p className="mt-3">
              We do <strong>not</strong> sell, rent, or trade your personal information to third parties, and we do not use your data for third-party advertising.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              5. Data Security &amp; Retention
            </h2>
            <p>
              All data transmitted between the Sudarshan app and our servers is encrypted in transit using HTTPS/TLS. We retain your account and profile information for as long as your account remains active or as needed to provide the service.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              6. Account &amp; Data Deletion
            </h2>
            <p>
              You may request deletion of your Sudarshan account and associated personal data (including your email, name, mobile number, temple, and center details) at any time by emailing us at{" "}
              <a
                href="mailto:shivajiwarankartest1@gmail.com?subject=Sudarshan%20Account%20Deletion%20Request"
                className="text-orange-700 font-semibold underline hover:text-orange-800"
              >
                shivajiwarankartest1@gmail.com
              </a>{" "}
              with the subject line <strong>&ldquo;Sudarshan Account Deletion Request&rdquo;</strong>. We will process deletion requests promptly.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              7. Children&rsquo;s Privacy
            </h2>
            <p>
              Sudarshan is a curated devotional media library intended for general audiences and community members. We do not knowingly collect personal information from children under 13 without parental or guardian consent. If you believe a child has provided personal data, please contact us so we can remove it.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              8. Changes to This Policy
            </h2>
            <p>
              We may update this Privacy Policy from time to time. Any updates will be posted on this page with an updated effective date.
            </p>
          </section>

          <section className="bg-orange-50 rounded-2xl p-5 border border-orange-100">
            <h2 className="text-lg font-bold text-slate-900 mb-1">
              9. Contact Us
            </h2>
            <p>
              If you have any questions about this Privacy Policy or your data, please contact:
            </p>
            <p className="mt-2 font-semibold text-orange-800">
              <a
                href="mailto:shivajiwarankartest1@gmail.com"
                className="underline hover:text-orange-900"
              >
                shivajiwarankartest1@gmail.com
              </a>
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
