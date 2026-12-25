import { createContext, useContext, useState, useCallback, useEffect, ReactNode } from "react";
import { apiBaseUrl } from "../config/api";

const backendUrl = apiBaseUrl;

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
        terminalPosition?: "bottom" | "right" | "left";
        sidebarCollapsed?: boolean;
        terminalCollapsed?: boolean;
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
                const res = await fetch(`${backendUrl}/api/auth/me`, {
                    credentials: "include",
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