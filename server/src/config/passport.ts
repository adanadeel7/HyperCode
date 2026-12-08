import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import passport from "passport";
import { User } from "../models/Users.models.js"; 

const clientid = (process.env.GOOGLE_CLIENT_ID || "").trim().replace(/^["']|["']$/g, "");
const clientsecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim().replace(/^["']|["']$/g, "");

const isProduction = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);

const callback = process.env.GOOGLE_CALLBACK_URL 

passport.use(
    new GoogleStrategy({
        clientID: clientid, 
        clientSecret: clientsecret, 
        callbackURL: callback,
        proxy: true
    }, 
    async (accessToken: string, refreshToken: string, profile: any, done: any) => {
        try {
            const primaryEmail = profile.emails && profile.emails[0];
            const rawEmail = primaryEmail ? primaryEmail.value : "";
            const isGoogleEmailVerified =
                primaryEmail?.verified === true || profile._json?.email_verified === true;

            if (!rawEmail) {
                return done(new Error("No email found in Google profile"), undefined);
            }

            if (!isGoogleEmailVerified) {
                return done(null, false, { message: "Google email address is not verified." });
            }

            const email = String(rawEmail).toLowerCase().trim();

            // 1. Fast path: returning Google user matched by googleId
            let user = await User.findOne({ googleId: profile.id });
            if (user) {
                return done(null, user);
            }

            // 2. Check if an account already exists with this email
            user = await User.findOne({ email });

            if (user) {
                // Never silently link Google OAuth onto an unverified email/password account
                if (!user.isEmailVerified) {
                    return done(null, false, {
                        message: "An unverified account with this email already exists. Please verify your email first.",
                    });
                }

                user.googleId = profile.id;
                await user.save();
            } else {
                user = await User.create({
                    name: profile.displayName || (profile.name ? `${profile.name.givenName || ""} ${profile.name.familyName || ""}`.trim() : "") || email.split("@")[0] || "User",
                    email,
                    googleId: profile.id,
                    isEmailVerified: true,
                });
            }

            return done(null, user);
        } catch(err) { 
            console.error("Google Auth Strategy Exception:", err);
            return done(err as Error, undefined);
        }
    })
);

passport.serializeUser((user: any, done: (err: any, id?: unknown) => void) => { 
    done(null, user._id);
});

passport.deserializeUser(async (id: string, done: (err: any, user?: any) => void) => {
    try { 
        const user = await User.findById(id);
        done(null, user);
    } catch (error) { 
        done(error, null);
    }
});