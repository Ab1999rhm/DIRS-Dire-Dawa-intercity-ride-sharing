import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { paymentsAPI } from '../../services/api';
import { Card } from '../../components/common';
import { EmptyStateIllustration } from '../../components/common/Backgrounds';
import EmptyState from '../../components/common/EmptyState';
import { FaWallet, FaMoneyBillWave, FaCalendar, FaClock, FaChartLine, FaCar, FaArrowUp } from 'react-icons/fa';
import { useToast } from '../../components/common/Toast';
import './Driver.css';

const DriverEarnings = () => {
  const { t, translateCity = (v) => v, translateStatus = (v) => v } = useLanguage();
  const { user, socket } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [earnings, setEarnings] = useState({ today: 0, week: 0, month: 0, total: 0, availableBalance: 0 });
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  const availableBalance = earnings.availableBalance || 0;

  const fetchEarnings = useCallback(async (showLoading = true) => {
    try {
      if (showLoading) setLoading(true);
      const [earningsRes, historyRes] = await Promise.all([
        paymentsAPI.earnings(),
        paymentsAPI.earningsHistory({ limit: 50 })
      ]);

      if (earningsRes.data) {
        setEarnings({
          today: earningsRes.data.todayEarnings || earningsRes.data.today || 0,
          week: earningsRes.data.weekEarnings || earningsRes.data.week || 0,
          month: earningsRes.data.monthEarnings || earningsRes.data.month || 0,
          total: earningsRes.data.totalEarnings || earningsRes.data.total || 0,
          availableBalance: earningsRes.data.availableBalance || 0
        });
      }

      setHistory(historyRes.data?.payments || historyRes.data || []);
      setError(null);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load earnings');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEarnings();
  }, [fetchEarnings]);

  useEffect(() => {
    if (!socket) return undefined;
    const refreshEarnings = () => fetchEarnings(false);
    socket.on('driver_earnings_updated', refreshEarnings);
    return () => socket.off('driver_earnings_updated', refreshEarnings);
  }, [socket, fetchEarnings]);

  const handleWithdraw = async () => {
    const amount = parseFloat(withdrawAmount);
    if (!amount || amount < 100) {
      toast.error('Minimum withdrawal is 100 ETB');
      return;
    }
    if (amount > availableBalance) {
      toast.error('Insufficient balance');
      return;
    }

    const accounts = user?.withdrawalAccounts || [];
    const savedAccount = accounts.find(a => a.isDefault) || accounts[0] || user?.withdrawalAccount;
    if (!savedAccount?.accountName || !savedAccount?.accountNumber) {
      toast.error('Please set up your withdrawal method in Profile > Payment first');
      return;
    }

    setWithdrawing(true);
    try {
      await paymentsAPI.withdraw({
        amount,
        method: savedAccount.method || 'telebirr',
        accountDetails: {
          accountName: savedAccount.accountName,
          accountNumber: savedAccount.accountNumber,
          bankCode: savedAccount.bankCode
        }
      });
      toast.success('Withdrawal request submitted for admin approval');
      setWithdrawAmount('');
      fetchEarnings();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Withdrawal failed');
    } finally {
      setWithdrawing(false);
    }
  };

  const handleInstantCashout = async () => {
    if (!availableBalance || availableBalance < 100) {
      toast.error('Minimum cashout is 100 ETB');
      return;
    }

    const accounts = user?.withdrawalAccounts || [];
    const savedAccount = accounts.find(a => a.isDefault) || accounts[0] || user?.withdrawalAccount;
    if (!savedAccount?.accountName || !savedAccount?.accountNumber) {
      toast.error('Please set up your withdrawal method in Profile > Payment first');
      return;
    }

    setWithdrawing(true);
    try {
      await paymentsAPI.withdraw({
        amount: availableBalance,
        method: savedAccount.method || 'telebirr',
        accountDetails: {
          accountName: savedAccount.accountName,
          accountNumber: savedAccount.accountNumber,
          bankCode: savedAccount.bankCode
        }
      });
      toast.success('Cashout request submitted for admin approval');
      fetchEarnings();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Cashout failed');
    } finally {
      setWithdrawing(false);
    }
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (loading) {
    return (
      <div className="driver-page driver-earnings-page">
        <div className="earnings-page-header">
          <span className="earnings-page-kicker"><FaWallet /> {t('driver.driverWallet')}</span>
          <h1 className="page-title">{t('driver.earnings')}</h1>
        </div>
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </div>
    );
  }

  return (
    <div className="driver-page driver-earnings-page">
      <div className="earnings-page-header">
        <div>
          <span className="earnings-page-kicker"><FaWallet /> {t('driver.driverWallet')}</span>
          <h1 className="page-title">{t('driver.earnings')}</h1>
          <p>{t('driver.walletDesc')}</p>
        </div>
        <div className="earnings-page-header-icon"><FaMoneyBillWave /></div>
      </div>

      {error && <div className="error-banner" onClick={() => setError(null)}>{error}</div>}

      <Card className="balance-card earnings-wallet-card" padding="lg">
        <div className="earnings-wallet-top">
          <div>
            <span className="earnings-wallet-label">{t('driver.availableToWithdraw')}</span>
            <div className="earnings-wallet-amount">{availableBalance.toFixed(2)} <span>ETB</span></div>
          </div>
          <div className="earnings-wallet-icon"><FaWallet /></div>
        </div>
        <div className="earnings-wallet-footer">
          <div><span>{t('driver.lifetimeNetEarnings')}</span><strong>{earnings.total.toFixed(2)} ETB</strong></div>
          <p>{t('driver.commissionNote')}</p>
        </div>
      </Card>

      <Card className="earnings-section earnings-withdraw-card" padding="lg">
        <div className="earnings-section-heading">
          <div>
            <h2 className="section-title">{t('driver.withdrawFunds')}</h2>
            <p>{t('driver.withdrawFundsDesc')}</p>
          </div>
        </div>

        <div className="input-group" style={{ marginBottom: 16 }}>
          <label>{t('driver.amountMin100')}</label>
          <div className="input-wrapper driver-withdraw-amount-wrapper">
            <FaMoneyBillWave className="input-icon driver-withdraw-amount-icon" />
            <input
              className="driver-withdraw-amount-input"
              type="number"
              placeholder={t('driver.enterAmount')}
              value={withdrawAmount}
              onChange={e => setWithdrawAmount(e.target.value)}
              min="100"
              max={availableBalance}
              style={{ border: 'none', background: 'transparent', outline: 'none' }}
            />
          </div>
        </div>

        {(() => {
          const accounts = user?.withdrawalAccounts || [];
          const defaultAcc = accounts.find(a => a.isDefault) || accounts[0] || user?.withdrawalAccount;
          if (defaultAcc?.accountName) {
            return (
              <div style={{ padding: '12px 16px', background: 'var(--bg-secondary, #f8fafc)', borderRadius: 10, marginBottom: 16, border: '1px solid var(--border-light, #e2e8f0)' }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>{t('driver.withdrawalTo')}</div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{defaultAcc.accountName}</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  {defaultAcc.method === 'telebirr' ? 'Telebirr' : defaultAcc.method === 'cbe_birr' ? 'CBE Birr' : 'Bank'}: {defaultAcc.accountNumber}
                </div>
                {accounts.length > 1 && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{accounts.length} {t('driver.accountsAvailable')}</div>
                )}
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                  {t('driver.changeIn')} <span style={{ color: 'var(--primary)', cursor: 'pointer' }} onClick={() => navigate('/driver/profile')}>{t('driver.profilePayment')}</span>
                </div>
              </div>
            );
          }
          return (
            <div style={{ padding: '12px 16px', background: '#fef3c7', borderRadius: 10, marginBottom: 16, border: '1px solid #fcd34d' }}>
              <div style={{ fontSize: 13, color: '#92400e' }}>
                {t('driver.setupWithdrawalPromptPrefix')} <span style={{ fontWeight: 600, cursor: 'pointer' }} onClick={() => navigate('/driver/profile')}>{t('driver.profilePayment')}</span> {t('driver.setupWithdrawalPromptSuffix')}
              </div>
            </div>
          );
        })()}

        <div className="driver-withdraw-note">
          <FaClock size={13} /> <span>{t('driver.withdrawalReviewNote')}</span>
        </div>
        <button
          type="button"
          disabled={withdrawing}
          onClick={handleWithdraw}
          style={{ width: '100%', padding: '12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '8px' }}
        >
          <FaArrowUp style={{ marginRight: 6 }} /> {withdrawing ? t('driver.processing') : t('driver.requestWithdrawal')}
        </button>
        <button
          type="button"
          disabled={withdrawing || availableBalance < 100}
          onClick={handleInstantCashout}
          style={{ width: '100%', padding: '12px', background: '#059669', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
        >
          ⚡ {withdrawing ? t('driver.processing') : `${t('driver.cashoutFullBalance')} (${availableBalance?.toFixed(2)} ETB)`}
        </button>
      </Card>

      <div className="earnings-section earnings-stat-section">
        <div className="earnings-section-heading">
          <div>
            <h2 className="section-title">{t('driver.earningsStats')}</h2>
            <p>{t('driver.netTripPayoutsDesc')}</p>
          </div>
        </div>
        <div className="earnings-cards earnings-stat-cards">
          <Card className="earnings-card today" padding="md">
            <span className="earnings-period"><FaClock /> {t('driver.today')}</span>
            <span className="earnings-value">{earnings.today?.toFixed(2)} ETB</span>
          </Card>
          <Card className="earnings-card week" padding="md">
            <span className="earnings-period"><FaCalendar /> {t('driver.thisWeek')}</span>
            <span className="earnings-value">{earnings.week?.toFixed(2)} ETB</span>
          </Card>
          <Card className="earnings-card month" padding="md">
            <span className="earnings-period"><FaChartLine /> {t('driver.thisMonth')}</span>
            <span className="earnings-value">{earnings.month?.toFixed(2)} ETB</span>
          </Card>
        </div>
      </div>

      <div className="earnings-history earnings-history-panel">
        <div className="earnings-section-heading">
          <div>
            <h2 className="section-title">{t('driver.earningsHistory')}</h2>
            <p>{t('driver.completedPayoutsDesc')}</p>
          </div>
        </div>

        {history.length === 0 ? (
          <EmptyState
            icon={<EmptyStateIllustration type="earnings" />}
            title={t('driver.noEarnings')}
            description={t('driver.noEarningsDesc')}
          />
        ) : (
          <div className="history-list">
            {history.map(payment => {
              const isUnsettledIntercity = payment.type === 'trip_payment'
                && Boolean(payment.vehicleTrip)
                && Number(payment.driverEarnings || 0) === 0
                && payment.vehicleTrip.payoutStatus !== 'paid'
                && payment.vehicleTrip.status !== 'completed';
              return (
              <Card key={payment._id} className="history-item earnings-history-item" padding="md">
                <div className="earnings-history-main">
                  <div className={`earnings-history-icon ${payment.type === 'withdrawal' ? 'withdrawal' : 'trip'}`}>
                  {payment.type === 'withdrawal' ? (
                    <FaArrowUp />
                  ) : (
                    <FaCar />
                  )}
                  </div>
                  <div className="earnings-history-copy">
                    <h4>
                      {payment.type === 'withdrawal' 
                        ? `${t('driver.withdrawalLabel')} - ${payment.method || 'N/A'}`
                        : payment.vehicleTrip
                          ? `${translateCity(payment.vehicleTrip.departureCity)} → ${translateCity(payment.vehicleTrip.destinationCity)}`
                          : payment.trip?.pickupLocation?.address
                            ? `${translateCity(payment.trip.pickupLocation.address)} → ${translateCity(payment.trip.dropoffLocation?.address) || 'N/A'}`
                            : t('driver.tripEarning')
                      }
                    </h4>
                    <span className="history-date">{formatDate(payment.createdAt)}</span>
                    {payment.type === 'trip_payment' && (
                      <span className="earnings-history-breakdown">
                        {t('driver.fareLabel')} ETB {Number(payment.fareAmount || payment.amount || 0).toFixed(2)}
                        {' · '}
                        {isUnsettledIntercity
                          ? t('driver.commissionOnComplete')
                          : `${t('driver.platformCommission')} ETB ${Number(payment.platformCommission || 0).toFixed(2)}`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="earnings-history-amount">
                  <div className="earnings-history-amount-copy">
                    <span className={payment.type === 'withdrawal' ? 'withdrawal-amount' : 'credited-amount'}>
                      {payment.type === 'withdrawal'
                        ? `-${Number(payment.amount || 0).toFixed(2)} ETB`
                        : isUnsettledIntercity
                          ? t('driver.pending')
                          : `+${Number(payment.driverEarnings ?? payment.amount ?? 0).toFixed(2)} ETB`}
                    </span>
                    {payment.type === 'trip_payment' && (
                      <small>{isUnsettledIntercity ? t('driver.heldUntilComplete') : t('driver.netPayout')}</small>
                    )}
                  </div>
                  <span className={`earnings-status ${isUnsettledIntercity ? 'pending' : payment.status}`}>
                    {payment.type === 'trip_payment' && payment.status === 'completed'
                      ? (isUnsettledIntercity ? t('driver.inEscrow') : t('driver.credited'))
                      : translateStatus(payment.status)}
                  </span>
                </div>
              </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default DriverEarnings;
