import React, { useState, useEffect, useCallback } from 'react';
import './index.css';

const BASE_URL = 'https://crm.skch.cz/ajax0/procedure.php?cmd=';
const AUTH_HEADER = "Basic " + btoa("coffe:kafe");
const NOTIFICATION_INTERVAL_SEC = 30;

const urlBase64ToUint8Array = (base64String) => {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
};

const App = () => {
    const [users, setUsers] = useState([]);
    const [drinkTypes, setDrinkTypes] = useState([]);
    const [selectedUser, setSelectedUser] = useState('');
    const [drinkCounts, setDrinkCounts] = useState({});
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [notifications, setNotifications] = useState([]);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [history, setHistory] = useState([]);
    const [historyScope, setHistoryScope] = useState('all');
    const [historyPeriod, setHistoryPeriod] = useState('day');
    const [isLoadingHistory, setIsLoadingHistory] = useState(false);
    const [notificationPermission, setNotificationPermission] = useState("Notification" in window ? Notification.permission : "default");

    const addNotification = useCallback((text, type) => {
        const id = Date.now();
        setNotifications(prev => [...prev, { id, text, type }]);
        setTimeout(() => {
            setNotifications(prev => prev.filter(n => n.id !== id));
        }, 5000);
    }, []);

    const removeNotification = (id) => {
        setNotifications(prev => prev.filter(n => n.id !== id));
    };

    const requestNotificationPermission = async () => {
        if (!("Notification" in window)) {
            addNotification('Tento prohlížeč nepodporuje notifikace.', 'error');
            return;
        }
        const permission = await Notification.requestPermission();
        setNotificationPermission(permission);
        if (permission === 'granted') {
            addNotification('Notifikace byly povoleny!', 'success');
        } else {
            addNotification('Notifikace byly zamítnuty. Můžeš to změnit v nastavení prohlížeče.', 'error');
        }
    };

    const fetchApi = useCallback(async (cmd, options = {}) => {
        const res = await fetch(`${BASE_URL}${cmd}`, {
            ...options,
            headers: {
                'Authorization': AUTH_HEADER,
                'Content-Type': 'application/json',
                ...(options.headers || {})
            },
            credentials: 'include'
        });
        if (!res.ok) throw new Error(`Chyba serveru: ${res.status}`);
        return res.json();
    }, []);

    const syncOfflineData = useCallback(async () => {
        const offlineData = JSON.parse(localStorage.getItem('offlineDrinks') || '[]');
        if (offlineData.length === 0) return;

        let successCount = 0;
        for (const payload of offlineData) {
            try {
                await fetchApi('saveDrinks', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                });
                successCount++;
            } catch (error) {
                console.error(error);
            }
        }

        if (successCount === offlineData.length) {
            localStorage.removeItem('offlineDrinks');
            addNotification('Offline data byla úspěšně synchronizována.', 'success');
        } else {
            const remaining = offlineData.slice(successCount);
            localStorage.setItem('offlineDrinks', JSON.stringify(remaining));
            addNotification('Některá offline data se nepodařilo odeslat.', 'error');
        }
    }, [fetchApi, addNotification]);

    useEffect(() => {
        if ('serviceWorker' in navigator && 'PushManager' in window) {
            navigator.serviceWorker.register('/sw.js')
                .then(registration => {
                    return registration.pushManager.getSubscription()
                        .then(subscription => {
                            if (subscription) {
                                return subscription;
                            }
                            const vapidPublicKey = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
                            const convertedVapidKey = urlBase64ToUint8Array(vapidPublicKey);
                            return registration.pushManager.subscribe({
                                userVisibleOnly: true,
                                applicationServerKey: convertedVapidKey
                            });
                        });
                })
                .then(subscription => {
                    console.log(JSON.stringify(subscription));
                })
                .catch(error => {
                    console.error(error);
                });
        }
    }, []);

    useEffect(() => {
        const handleOnline = () => {
            setIsOnline(true);
            syncOfflineData();
        };
        const handleOffline = () => setIsOnline(false);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, [syncOfflineData]);

    useEffect(() => {
        const init = async () => {
            try {
                const [peopleData, typesData] = await Promise.all([
                    fetchApi('getPeopleList'),
                    fetchApi('getTypesList')
                ]);
                setUsers(Object.values(peopleData));
                setDrinkTypes(Object.values(typesData));
                
                const initialCounts = {};
                Object.values(typesData).forEach(drink => {
                    initialCounts[drink.ID] = 0;
                });
                setDrinkCounts(initialCounts);
            } catch (error) {
                addNotification(`Chyba načítání: ${error.message}`, 'error');
            }
        };
        init();
    }, [fetchApi, addNotification]);

    const loadHistory = useCallback(async () => {
        setIsLoadingHistory(true);
        try {
            let cmd = `getSummaryOfDrinks&period=${historyPeriod}`;
            if (historyScope === 'user' && selectedUser) {
                cmd += `&userId=${selectedUser}`;
            }
            const data = await fetchApi(cmd);
            const summary = Array.isArray(data) ? data : Object.values(data);
            setHistory(summary);
        } catch (error) {
            addNotification(`Chyba historie: ${error.message}`, 'error');
            setHistory([]);
        } finally {
            setIsLoadingHistory(false);
        }
    }, [fetchApi, historyPeriod, historyScope, selectedUser, addNotification]);

    useEffect(() => {
        loadHistory();
    }, [loadHistory]);

    useEffect(() => {
        const ms = NOTIFICATION_INTERVAL_SEC * 1000;
        if (!ms || ms <= 0 || !selectedUser || notificationPermission !== 'granted') return;

        const sendNotification = async () => {
            if (!("Notification" in window) || Notification.permission !== "granted") return;
            try {
                const currentUser = users.find(u => String(u.ID) === String(selectedUser));
                const userName = currentUser ? currentUser.name : 'Neznámý uživatel';

                const [dailyData, monthlyData] = await Promise.all([
                    fetchApi(`getSummaryOfDrinks&period=day&userId=${selectedUser}`),
                    fetchApi(`getSummaryOfDrinks&period=month&userId=${selectedUser}`)
                ]);

                const dailySummary = Array.isArray(dailyData) ? dailyData : Object.values(dailyData);
                const monthlySummary = Array.isArray(monthlyData) ? monthlyData : Object.values(monthlyData);

                const dailyText = dailySummary.length > 0
                    ? dailySummary.map(item => `${item[1]}x ${item[0]}`).join(', ')
                    : 'nic';
                
                const monthlyText = monthlySummary.length > 0
                    ? monthlySummary.map(item => `${item[1]}x ${item[0]}`).join(', ')
                    : 'nic';
                
                new Notification(`Kafíčko - ${userName}`, { 
                    body: `Dnes: ${dailyText}\nTento měsíc: ${monthlyText}` 
                });
            } catch (error) {
                console.error(error);
            }
        };

        const intervalId = setInterval(sendNotification, ms);
        return () => clearInterval(intervalId);
    }, [selectedUser, fetchApi, notificationPermission, users]);

    const handleCountChange = (id, delta) => {
        setDrinkCounts(prev => {
            const current = prev[id] || 0;
            const next = current + delta;
            return { ...prev, [id]: next >= 0 ? next : 0 };
        });
    };

    const handleSubmit = async () => {
        if (!selectedUser) {
            addNotification('Vyber uživatele!', 'error');
            return;
        }

        const drinksPayload = drinkTypes.map(drink => ({
            type: drink.typ,
            value: drinkCounts[drink.ID] || 0
        })).filter(d => d.value > 0);

        if (drinksPayload.length === 0) {
            addNotification('Zadej alespoň jeden drink.', 'error');
            return;
        }

        setIsSubmitting(true);
        const payload = { user: selectedUser, drinks: drinksPayload };

        if (!isOnline) {
            const offlineData = JSON.parse(localStorage.getItem('offlineDrinks') || '[]');
            offlineData.push(payload);
            localStorage.setItem('offlineDrinks', JSON.stringify(offlineData));
            addNotification('Jsi offline. Uloženo a odešle se později.', 'warning');
            
            const resetCounts = {};
            drinkTypes.forEach(d => resetCounts[d.ID] = 0);
            setDrinkCounts(resetCounts);
            setIsSubmitting(false);
            return;
        }

        try {
            await fetchApi('saveDrinks', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            addNotification('Vše uloženo! 🍻', 'success');
            
            const resetCounts = {};
            drinkTypes.forEach(d => resetCounts[d.ID] = 0);
            setDrinkCounts(resetCounts);
            loadHistory();
        } catch (error) {
            addNotification(`Chyba: ${error.message}`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="app-container">
            <div className="notifications-container">
                {notifications.map(n => (
                    <div 
                        key={n.id} 
                        className={`notification notification-${n.type}`}
                        onClick={() => removeNotification(n.id)}
                    >
                        {n.text}
                    </div>
                ))}
            </div>

            <main className="glass-panel">
                <div className={`status-indicator ${isOnline ? 'status-online' : 'status-offline'}`}>
                    {isOnline ? '● Online' : '● Offline'}
                </div>

                <header className="app-header">
                    <h1>Kafíčko</h1>
                    <p>Zaznamenej svůj pitný režim</p>
                </header>
                
                {notificationPermission === 'default' && (
                    <div className="form-group">
                        <button type="button" className="btn-secondary" onClick={requestNotificationPermission}>
                            🔔 Povolit notifikace
                        </button>
                    </div>
                )}
                
                <div className="form-group main-user-select">
                    <label htmlFor="user-select">Kdo pije?</label>
                    <select 
                        id="user-select" 
                        value={selectedUser} 
                        onChange={(e) => setSelectedUser(e.target.value)}
                        disabled={users.length === 0}
                    >
                        <option value="" disabled>
                            {users.length === 0 ? 'Načítám...' : 'Vyber uživatele...'}
                        </option>
                        {users.map(u => (
                            <option key={u.ID} value={u.ID}>{u.name}</option>
                        ))}
                    </select>
                </div>

                <hr className="divider" />

                <div className="drink-input-list">
                    {drinkTypes.map(drink => (
                        <div key={drink.ID} className="drink-input-item">
                            <label>{drink.typ}</label>
                            <div className="amount-control">
                                <button 
                                    type="button" 
                                    className="btn-amount-minus" 
                                    onClick={() => handleCountChange(drink.ID, -1)}
                                    disabled={!selectedUser}
                                >-</button>
                                <div className="drink-quantity-display">
                                    {drinkCounts[drink.ID] || 0}
                                </div>
                                <button 
                                    type="button" 
                                    className="btn-amount-plus" 
                                    onClick={() => handleCountChange(drink.ID, 1)}
                                    disabled={!selectedUser}
                                >+</button>
                            </div>
                        </div>
                    ))}
                </div>

                <hr className="divider" />

                <div className="button-group">
                    <button 
                        type="button" 
                        className="btn-primary" 
                        onClick={handleSubmit}
                        disabled={!selectedUser || isSubmitting}
                    >
                        {isSubmitting ? 'Odesílám...' : '🚀 Odeslat'}
                    </button>
                </div>

                <hr className="divider" />

                <div className="history-section">
                    <h3>Přehled</h3>
                    
                    <div className="tabs">
                        <button 
                            className={`tab-btn ${historyScope === 'all' ? 'active' : ''}`}
                            onClick={() => setHistoryScope('all')}
                        >Všichni</button>
                        <button 
                            className={`tab-btn ${historyScope === 'user' ? 'active' : ''}`}
                            onClick={() => setHistoryScope('user')}
                            disabled={!selectedUser}
                        >Uživatel</button>
                    </div>

                    <div className="tabs">
                        <button 
                            className={`tab-btn ${historyPeriod === 'day' ? 'active' : ''}`}
                            onClick={() => setHistoryPeriod('day')}
                        >Denní</button>
                        <button 
                            className={`tab-btn ${historyPeriod === 'month' ? 'active' : ''}`}
                            onClick={() => setHistoryPeriod('month')}
                        >Měsíční</button>
                    </div>

                    <ul className="drink-list">
                        {isLoadingHistory ? (
                            <li className="empty-msg">Načítám přehled...</li>
                        ) : history.length === 0 ? (
                            <li className="empty-msg">Žádná data k zobrazení.</li>
                        ) : (
                            history.map((item, index) => {
                                if (Array.isArray(item) && item.length >= 2) {
                                    return (
                                        <li key={index} className="drink-item">
                                            <span><strong>{item[1]}x</strong> {item[0]}</span>
                                        </li>
                                    );
                                }
                                return null;
                            })
                        )}
                    </ul>
                </div>
            </main>
        </div>
    );
};

export default App;