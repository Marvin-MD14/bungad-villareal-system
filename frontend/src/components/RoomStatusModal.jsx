import { useCallback, useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import { DoorOpen, X, Loader2, RefreshCw, LogIn, LogOut, Clock } from 'lucide-react';
import { api } from '../utils/api';
import { fetchAll } from '../utils/fetchAll';

// POS comment: "Room Status or Checking in – Cashier not available".
// The backend already lets the CASHIER role list rooms and call
// /rooms/{id}/check_in/ and /rooms/{id}/check_out/ - this is the missing screen.

const DURATIONS = [30, 60, 90, 120];

export default function RoomStatusModal({
  isOpen,
  onClose,
  branchId,
  defaultCustomerName = '',
  isDarkMode = false,
}) {
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [checkInRoom, setCheckInRoom] = useState(null); // room being checked in
  const [form, setForm] = useState({ customer_name: '', service_type: '', duration_minutes: 60 });

  const load = useCallback(async () => {
    try {
      const all = await fetchAll('/rooms/');
      setRooms(branchId ? all.filter((r) => String(r.branch) === String(branchId)) : all);
    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Could not load rooms',
        text: error.response?.data?.detail || 'Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    setLoading(true);
    load();
    const timer = setInterval(load, 30000); // live refresh
    return () => clearInterval(timer);
  }, [isOpen, load]);

  if (!isOpen) return null;

  const panel = isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800';
  const input = isDarkMode
    ? 'bg-slate-700 border-slate-600 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-200 text-slate-700';

  const openCheckIn = (room) => {
    setCheckInRoom(room);
    setForm({ customer_name: defaultCustomerName, service_type: '', duration_minutes: 60 });
  };

  const submitCheckIn = async (e) => {
    e.preventDefault();
    if (!checkInRoom) return;
    setBusyId(checkInRoom.id);
    try {
      await api.post(`/rooms/${checkInRoom.id}/check_in/`, {
        customer_name: form.customer_name.trim(),
        service_type: form.service_type.trim(),
        duration_minutes: Number(form.duration_minutes),
      });
      setCheckInRoom(null);
      await load();
    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Check-in failed',
        text: error.response?.data?.detail || 'Unable to check in this room.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const checkOut = async (room) => {
    const ok = await Swal.fire({
      title: `Check out ${room.name}?`,
      text: room.customer_name ? `Guest: ${room.customer_name}` : undefined,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, check out',
    });
    if (!ok.isConfirmed) return;
    setBusyId(room.id);
    try {
      await api.post(`/rooms/${room.id}/check_out/`);
      await load();
    } catch (error) {
      Swal.fire({
        icon: 'error',
        title: 'Check-out failed',
        text: error.response?.data?.detail || 'Unable to check out this room.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const available = rooms.filter((r) => !r.is_occupied).length;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[110] p-4">
      <div className={`${panel} border rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl`}>
        {/* Header */}
        <div className={`sticky top-0 ${panel} border-b p-4 flex items-center justify-between z-10`}>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center">
              <DoorOpen size={18} className="text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Room Status &amp; Check-in</h3>
              <p className="text-[10px] text-slate-500">
                {available} available · {rooms.length - available} occupied
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => { setLoading(true); load(); }}
              title="Refresh"
              className={`p-1.5 rounded-lg ${isDarkMode ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`}
            >
              <RefreshCw size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-lg ${isDarkMode ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="p-4">
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="animate-spin text-cyan-600" size={32} />
            </div>
          ) : rooms.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-10">No rooms set up for this branch.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {rooms.map((room) => {
                const occupied = Boolean(room.is_occupied);
                return (
                  <div
                    key={room.id}
                    className={`rounded-xl border p-3 flex flex-col gap-2 ${
                      occupied
                        ? isDarkMode ? 'border-rose-500/50 bg-rose-500/10' : 'border-rose-200 bg-rose-50'
                        : isDarkMode ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-emerald-200 bg-emerald-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{room.name}</span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          occupied ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {occupied ? 'Occupied' : 'Available'}
                      </span>
                    </div>
                    {room.room_type && (
                      <p className="text-[10px] text-slate-500 uppercase">{room.room_type}</p>
                    )}

                    {occupied ? (
                      <div className="text-xs space-y-0.5">
                        <p><span className="text-slate-500">Guest:</span> <b>{room.customer_name || '—'}</b></p>
                        {room.service_type && <p><span className="text-slate-500">Service:</span> {room.service_type}</p>}
                        <p className="flex items-center gap-1">
                          <Clock size={11} className="text-slate-500" />
                          {Number(room.time_remaining) > 0
                            ? `${room.time_remaining} min left`
                            : 'Time is up'}
                          {room.duration_minutes ? ` (of ${room.duration_minutes})` : ''}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Ready for the next guest.</p>
                    )}

                    <div className="mt-auto">
                      {occupied ? (
                        <button
                          type="button"
                          disabled={busyId === room.id}
                          onClick={() => checkOut(room)}
                          className="w-full py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <LogOut size={13} /> Check out
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === room.id}
                          onClick={() => openCheckIn(room)}
                          className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <LogIn size={13} /> Check in
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Check-in form */}
        {checkInRoom && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[120] p-4">
            <form onSubmit={submitCheckIn} className={`${panel} border rounded-2xl w-full max-w-sm p-4 space-y-3 shadow-2xl`}>
              <h4 className="text-sm font-bold">Check in · {checkInRoom.name}</h4>
              <div>
                <label className="block text-[10px] font-bold uppercase mb-1 text-slate-500">Guest name</label>
                <input
                  autoFocus
                  value={form.customer_name}
                  onChange={(e) => setForm((p) => ({ ...p, customer_name: e.target.value }))}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                  placeholder="Customer name"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase mb-1 text-slate-500">Service</label>
                <input
                  value={form.service_type}
                  onChange={(e) => setForm((p) => ({ ...p, service_type: e.target.value }))}
                  className={`${input} w-full rounded-lg border p-2 text-xs`}
                  placeholder="e.g. Whole Body Massage"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase mb-1 text-slate-500">Duration</label>
                <div className="flex gap-2">
                  {DURATIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, duration_minutes: d }))}
                      className={`flex-1 py-1.5 rounded-lg border text-xs font-bold ${
                        Number(form.duration_minutes) === d
                          ? 'bg-cyan-600 border-cyan-600 text-white'
                          : isDarkMode ? 'border-slate-600 text-slate-300' : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      {d}m
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCheckInRoom(null)}
                  className={`flex-1 py-2 rounded-lg border text-xs font-bold ${isDarkMode ? 'border-slate-600' : 'border-slate-200'}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === checkInRoom.id}
                  className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  Check in
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}