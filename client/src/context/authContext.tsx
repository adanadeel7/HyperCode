import { createContext, useContext, useState, useCallback, useEffect, ReactNode } from "react";

const isLocalhost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");
const backendUrl =
  import.meta.env.VITE_BACKEND_URL ||
  (isLocalhost ? "http://localhost:8000" : "https://hypercode-18ib.onrender.com");

interface User { 
    id?: string;
    _id?: string;
    name: string;
    email: string;
    isEmailVerified?: boolean;
    isTwoFactorEnabled?: boolean;
    hasPassword?: boolean;
    editorSettings ?: { 
         theme: string;
        fontSize: number;
        wordWrap: boolean;
        minimap: boolean;
    } 
}

interface AuthContextType { 
   user: User | null;
   setUser: (value: React.SetStateAction<User | null>) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

function AuthProvider({children} : AuthProviderProps) { 
    const [user, setUser] = useState<User | null>(() => {
        const storedUser = localStorage.getItem("user");
        if (storedUser) {
            try {
                return JSON.parse(storedUser);
            } catch (e) {
                console.error("Failed to parse user from localStorage", e);
            }
        }
        return null;
    });

    const setPersistedUser = useCallback((value: React.SetStateAction<User | null>) => {
        setUser((prev) => {
            const next = typeof value === "function" ? value(prev) : value;
            if (next) {
                localStorage.setItem("user", JSON.stringify(next));
            } else {
                localStorage.removeItem("user");
                localStorage.removeItem("token");
            }
            return next;
        });
    }, []);

    useEffect(() => {
        const isLight = user?.editorSettings?.theme === "light";
        document.documentElement.classList.toggle("dark", !isLight);
    }, [user?.editorSettings?.theme]);

    useEffect(() => {
        let isMounted = true;

        const syncUser = async () => {
            try {
                const token = localStorage.getItem("token");
                const headers: Record<string, string> = {};
                if (token) {
                    headers["Authorization"] = `Bearer ${token}`;
                }

                const res = await fetch(`${backendUrl}/api/auth/me`, {
                    credentials: "include",
                    headers,
                });

                if (!isMounted) return;

                if (res.status === 401) {
                    setPersistedUser(null);
                    return;
                }

                if (res.ok) {
                    const data = await res.json();
                    if (data?.success && data?.user) {
                        setPersistedUser(data.user);
                    }
                }
            } catch (err) {
                console.error("Failed to sync user session:", err);
            }
        };

        syncUser();

        return () => {
            isMounted = false;
        };
    }, [setPersistedUser]);

    return (
        <AuthContext.Provider value={{ user, setUser: setPersistedUser }}>
            {children}
        </AuthContext.Provider>
    );
}

function useAuth() { 
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
}   

export { AuthProvider, useAuth };