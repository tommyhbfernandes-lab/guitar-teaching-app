import React, { useState, useEffect } from 'react';
import { 
  StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, 
  Platform, Alert, Image, Linking 
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { initializeApp } from 'firebase/app';
import { 
  initializeAuth, getAuth, getReactNativePersistence, 
  createUserWithEmailAndPassword, signInWithEmailAndPassword, 
  onAuthStateChanged, sendEmailVerification, signOut 
} from 'firebase/auth';
import { 
  getFirestore, doc, setDoc, getDoc, collection, addDoc, getDocs, 
  deleteDoc, query, where, updateDoc, onSnapshot, orderBy 
} from 'firebase/firestore';
import { firebaseConfig } from './firebase';

// 1. Universal Firebase Setup
const app = initializeApp(firebaseConfig);
let auth;
if (Platform.OS === 'web') {
  auth = getAuth(app);
} else {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage)
  });
}
const db = getFirestore(app);

const CLOUD_NAME = 'sahu1fsb'; 
const UPLOAD_PRESET = 'guitar_app_unsigned'; 

const showAlert = (title, message) => {
  if (Platform.OS === 'web') {
    window.alert(message ? `${title}\n\n${message}` : title);
  } else {
    Alert.alert(title, message);
  }
};

const getYouTubeId = (url) => {
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
};

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true,
    }),
  });
}

async function ensureAndroidChannel() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('guitar-high', {
      name: 'Guitar lessons', importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250], lightColor: '#4f46e5',
    });
  }
}

const StyledButton = ({ title, onPress, color = '#4f46e5', textColor = '#ffffff', disabled = false }) => (
  <TouchableOpacity 
    onPress={onPress} disabled={disabled}
    style={[styles.button, { backgroundColor: disabled ? '#94a3b8' : color }]}
    activeOpacity={0.8}
  >
    <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
  </TouchableOpacity>
);

// --- UNIFIED NAVIGATION SHELL ---
const NavigationShell = ({ role, activeTab, setActiveTab, onLogout }) => {
  const tabs = role === 'teacher' 
    ? [
        { id: 'dashboard', label: 'My Lessons', icon: '📚' },
        { id: 'create', label: 'Create Lesson', icon: '➕' },
        { id: 'profile', label: 'Profile', icon: '👤' }
      ]
    : [
        { id: 'feed', label: 'Lessons Feed', icon: '🏠' },
        { id: 'progress', label: 'My Progress', icon: '✅' },
        { id: 'profile', label: 'Profile', icon: '👤' }
      ];

  return (
    <>
      {Platform.OS === 'web' && (
        <View style={styles.webSidebar}>
          <Text style={styles.sidebarTitle}>Guitar Master</Text>
          {tabs.map(tab => (
            <TouchableOpacity 
              key={tab.id} 
              onPress={() => setActiveTab(tab.id)} 
              style={[styles.webTabItem, activeTab === tab.id && styles.webTabActive]}
            >
              <Text style={styles.tabIcon}>{tab.icon}</Text>
              <Text style={[styles.webTabText, activeTab === tab.id && styles.webTabTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          ))}
          <View style={{ flex: 1 }} />
          <TouchableOpacity onPress={onLogout} style={styles.webTabItem}>
            <Text style={styles.tabIcon}>🚪</Text>
            <Text style={styles.webTabText}>Log Out</Text>
          </TouchableOpacity>
        </View>
      )}

      {Platform.OS !== 'web' && (
        <View style={styles.mobileBottomBar}>
          {tabs.map(tab => (
            <TouchableOpacity 
              key={tab.id} 
              onPress={() => setActiveTab(tab.id)} 
              style={styles.mobileTabItem}
            >
              <Text style={[styles.tabIcon, activeTab === tab.id && { transform: [{ scale: 1.2 }] }]}>{tab.icon}</Text>
              <Text style={[styles.mobileTabText, activeTab === tab.id && styles.mobileTabTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </>
  );
};

export default function App() {
  const [view, setView] = useState('login'); 
  const [activeTab, setActiveTab] = useState('dashboard');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [currentUserId, setCurrentUserId] = useState('');
  const [loading, setLoading] = useState(true);

  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonDesc, setLessonDesc] = useState('');
  const [lessonContent, setLessonContent] = useState('');
  const [editingLessonId, setEditingLessonId] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null); 
  const [uploading, setUploading] = useState(false); 

  const [profileBio, setProfileBio] = useState('');
  const [profileSocial, setProfileSocial] = useState('');
  const [profilePicUrl, setProfilePicUrl] = useState('');
  const [profilePicFile, setProfilePicFile] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [myLessons, setMyLessons] = useState([]);
  const [loadingMyLessons, setLoadingMyLessons] = useState(false);
  const [lessons, setLessons] = useState([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [completedLessonIds, setCompletedLessonIds] = useState([]);
  const [comments, setComments] = useState([]);
  const [commentInputs, setCommentInputs] = useState({}); 
  const [teacherDataMap, setTeacherDataMap] = useState({});

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!user.emailVerified) {
          try { await sendEmailVerification(user); } catch (e) {}
          await signOut(auth);
          showAlert('Email Not Verified', 'We sent a verification link to your inbox.');
          setLoading(false);
          return;
        }

        setCurrentUserId(user.uid);
        setEmail(user.email);
        const docRef = doc(db, 'users', user.uid);
        const docSnap = await getDoc(docRef);
        
        if (docSnap.exists()) {
          const userData = docSnap.data();
          setProfileBio(userData.bio || '');
          setProfileSocial(userData.social || '');
          setProfilePicUrl(userData.profilePic || '');
          setStatus('');

          if (userData.role === 'teacher') {
            setView('teacher-dashboard');
            setActiveTab('dashboard');
            loadMyLessons(user.uid);
          } else {
            setView('student-dashboard');
            setActiveTab('feed');
            loadProgress(user.uid);
          }
        } else {
          await setDoc(docRef, { email: user.email, role: 'student', createdAt: new Date().toISOString() });
          setView('student-dashboard');
          setActiveTab('feed');
          loadProgress(user.uid);
        }
      } else {
        setView('login');
        setCurrentUserId('');
        setEmail('');
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const registerForPushNotifications = async () => {
    if (Platform.OS === 'web') return;
    try {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
      await ensureAndroidChannel();
      const token = (await Notifications.getExpoPushTokenAsync()).data;
      await updateDoc(doc(db, 'users', currentUserId), { pushToken: token });
    } catch (e) { console.error('Push error:', e); }
  };

  useEffect(() => {
    if (view === 'student-dashboard' && currentUserId) {
      registerForPushNotifications();
    }
  }, [view, currentUserId]);

  useEffect(() => {
    if (view === 'student-dashboard') {
      setLoadingLessons(true);
      const unsubscribe = onSnapshot(collection(db, 'lessons'), async (snapshot) => {
        const lessonsList = [];
        snapshot.forEach((doc) => lessonsList.push({ id: doc.id, ...doc.data() }));
        setLessons(lessonsList);
        const teacherIds = [...new Set(lessonsList.map(l => l.teacherId).filter(Boolean))];
        const profiles = {};
        for (const tId of teacherIds) {
          const tSnap = await getDoc(doc(db, 'users', tId));
          if (tSnap.exists()) profiles[tId] = tSnap.data();
        }
        setTeacherDataMap(profiles);
        setLoadingLessons(false);
      });
      return () => unsubscribe();
    }
  }, [view]);

  useEffect(() => {
    if (view === 'student-dashboard') {
      const unsubscribe = onSnapshot(query(collection(db, 'comments'), orderBy('createdAt', 'desc')), (snapshot) => {
        const commentsList = [];
        snapshot.forEach((doc) => commentsList.push({ id: doc.id, ...doc.data() }));
        setComments(commentsList);
      });
      return () => unsubscribe();
    }
  }, [view]);

  const handleLogin = async () => {
    setStatus('Logging in...');
    try { await signInWithEmailAndPassword(auth, email, password); } 
    catch (error) { showAlert('Login Failed', 'Invalid email or password.'); setStatus(''); setLoading(false); }
  };

  const handleRegister = async () => {
    setStatus('Creating account...');
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      await sendEmailVerification(userCredential.user);
      await setDoc(doc(db, 'users', userCredential.user.uid), { email, role: 'student', createdAt: new Date().toISOString() });
      await signOut(auth);
      showAlert('Success', 'Account created! Check your email to verify, then log in.');
      setView('login'); 
    } catch (error) { showAlert('Error', error.message); setStatus(''); }
  };

  const handleProfilePicSelect = async () => {
    if (Platform.OS === 'web') {
      document.getElementById('profile-pic-input').click();
    } else {
      let result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 1 });
      if (!result.canceled) {
        setProfilePicFile({ uri: result.assets[0].uri, name: 'profile.jpg', type: 'image/jpeg' });
        showAlert('Image Selected', 'Click Save Profile to upload.');
      }
    }
  };

  const handleLessonFileSelect = async () => {
    if (Platform.OS === 'web') {
      document.getElementById('lesson-file-input').click();
    } else {
      Alert.alert("Upload File", "Choose file type", [
        { text: "Image", onPress: async () => {
            let result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images });
            if (!result.canceled) setSelectedFile({ uri: result.assets[0].uri, name: 'lesson_image.jpg', type: 'image/jpeg' });
        }},
        { text: "PDF", onPress: async () => {
            let result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' });
            if (!result.canceled) setSelectedFile({ uri: result.assets[0].uri, name: result.assets[0].name, type: result.assets[0].mimeType || 'application/pdf' });
        }},
        { text: "Cancel", style: "cancel" }
      ]);
    }
  };

  const uploadToCloudinary = async (file) => {
    const formData = new FormData();
    if (Platform.OS === 'web') {
      formData.append('file', file);
    } else {
      formData.append('file', { uri: file.uri, type: file.type, name: file.name });
    }
    formData.append('upload_preset', UPLOAD_PRESET);

    const isPdf = file.type === 'application/pdf' || (file.name && file.name.endsWith('.pdf'));
    const resourceType = isPdf ? 'raw' : 'image';
    const uploadUrl = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/upload`;

    const res = await fetch(uploadUrl, { method: 'POST', body: formData });
    const data = await res.json();
    if (!data.secure_url) throw new Error(data.error?.message || 'Upload failed');
    return data.secure_url;
  };

  const saveTeacherProfile = async () => {
    setSavingProfile(true);
    try {
      let finalPicUrl = profilePicUrl;
      if (profilePicFile) finalPicUrl = await uploadToCloudinary(profilePicFile);
      await updateDoc(doc(db, 'users', currentUserId), { bio: profileBio, social: profileSocial, profilePic: finalPicUrl });
      setProfilePicUrl(finalPicUrl);
      setProfilePicFile(null);
      showAlert('Success', 'Profile updated successfully!');
    } catch (error) { showAlert('Error', error.message); } 
    finally { setSavingProfile(false); }
  };

  const startEdit = (lesson) => {
    setLessonTitle(lesson.title); setLessonDesc(lesson.description); setLessonContent(lesson.content);
    setEditingLessonId(lesson.id); setSelectedFile(null); 
    if (Platform.OS === 'web') window.scrollTo(0, 0);
    setActiveTab('create');
  };

  const cancelEdit = () => {
    setLessonTitle(''); setLessonDesc(''); setLessonContent(''); setEditingLessonId(null); setSelectedFile(null);
  };

  const notifyStudents = async (title) => {
    try {
      const snap = await getDocs(collection(db, 'users'));
      const tokens = [];
      snap.forEach((doc) => { const d = doc.data(); if (d.role === 'student' && d.pushToken) tokens.push(d.pushToken); });
      if (tokens.length > 0) {
        const messages = tokens.map(token => ({ to: token, sound: 'default', title: '🎸 New Lesson!', body: title }));
        const response = await fetch('/.netlify/functions/send-push', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(messages),
        });
        console.log('Push response:', await response.json());
      }
    } catch (e) { console.error('Failed to notify:', e); }
  };

  const handleSaveLesson = async () => {
    if (!lessonTitle || !lessonDesc) { showAlert('Error', 'Please enter a title and description.'); return; }
    setUploading(true); setStatus('Saving...');
    try {
      let fileUrl = null; let fileType = null;
      if (selectedFile) { fileUrl = await uploadToCloudinary(selectedFile); fileType = selectedFile.type; }

      const lessonData = { title: lessonTitle, description: lessonDesc, content: lessonContent, fileUrl, fileType, updatedAt: new Date().toISOString() };

      if (editingLessonId) {
        await updateDoc(doc(db, 'lessons', editingLessonId), lessonData);
        showAlert('Success', 'Lesson updated!');
      } else {
        lessonData.teacherId = auth.currentUser.uid;
        lessonData.createdAt = new Date().toISOString();
        await addDoc(collection(db, 'lessons'), lessonData);
        showAlert('Success', 'Lesson published!');
        await notifyStudents(lessonTitle);
      }
      cancelEdit(); setStatus(''); loadMyLessons(auth.currentUser.uid);
      setActiveTab('dashboard');
    } catch (error) { showAlert('Error', error.message); } 
    finally { setUploading(false); }
  };

  const loadMyLessons = async (teacherId) => {
    setLoadingMyLessons(true);
    try {
      const q = query(collection(db, 'lessons'), where('teacherId', '==', teacherId));
      const querySnapshot = await getDocs(q);
      const lessonsList = [];
      querySnapshot.forEach((doc) => lessonsList.push({ id: doc.id, ...doc.data() }));
      setMyLessons(lessonsList);
    } catch (error) { console.error(error); } 
    finally { setLoadingMyLessons(false); }
  };

  const handleDeleteLesson = async (lessonId) => {
    if (editingLessonId === lessonId) cancelEdit();
    const confirmDelete = Platform.OS === 'web' ? window.confirm("Delete this lesson?") : await new Promise(resolve => Alert.alert("Delete", "Are you sure?", [{ text: "Cancel", onPress: () => resolve(false) }, { text: "Delete", onPress: () => resolve(true) }]));
    if (confirmDelete) {
      try { await deleteDoc(doc(db, 'lessons', lessonId)); loadMyLessons(auth.currentUser.uid); } 
      catch (error) { showAlert('Error', 'Failed to delete.'); }
    }
  };

  const loadProgress = async (userId) => {
    try {
      const q = query(collection(db, 'progress'), where('userId', '==', userId));
      const querySnapshot = await getDocs(q);
      const completedIds = [];
      querySnapshot.forEach((doc) => completedIds.push(doc.data().lessonId));
      setCompletedLessonIds(completedIds);
    } catch (error) { console.error(error); }
  };

  const toggleComplete = async (lessonId) => {
    const isCompleted = completedLessonIds.includes(lessonId);
    const progressId = `${currentUserId}_${lessonId}`;
    try {
      if (isCompleted) {
        await deleteDoc(doc(db, 'progress', progressId));
        setCompletedLessonIds(prev => prev.filter(id => id !== lessonId));
      } else {
        await setDoc(doc(db, 'progress', progressId), { userId: currentUserId, lessonId, completed: true, completedAt: new Date().toISOString() });
        setCompletedLessonIds(prev => [...prev, lessonId]);
      }
    } catch (error) { showAlert('Error', 'Failed to update progress.'); }
  };

  const postComment = async (lessonId) => {
    const text = commentInputs[lessonId];
    if (!text || text.trim() === '') return;
    try {
      await addDoc(collection(db, 'comments'), { lessonId, userId: currentUserId, userEmail: email, text, createdAt: new Date().toISOString() });
      setCommentInputs(prev => ({ ...prev, [lessonId]: '' }));
    } catch (error) { showAlert('Error', 'Failed to post comment.'); }
  };

  const handleLogout = async () => {
    cancelEdit(); await signOut(auth);
    setView('login'); 
    setActiveTab('dashboard');
    setStatus(''); setEmail(''); setPassword(''); 
    setMyLessons([]); setLessons([]); setCompletedLessonIds([]); setComments([]); setCurrentUserId(''); setTeacherDataMap({});
  };

  if (loading) {
    return (
      <View style={[styles.screen, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#4f46e5" />
      </View>
    );
  }

  if (view === 'login') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.centerContent}>
        <View style={styles.card}>
          <Text style={styles.headerTitle}>Guitar Master</Text>
          <TextInput style={styles.input} placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          <TextInput style={styles.input} placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry />
          {status ? <Text style={styles.errorText}>{status}</Text> : null}
          <StyledButton title="Log In" onPress={handleLogin} />
          <TouchableOpacity onPress={() => { setView('register'); setStatus(''); }} style={styles.linkContainer}>
            <Text style={styles.linkText}>Need an account? Register here</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  if (view === 'register') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.centerContent}>
        <View style={styles.card}>
          <Text style={styles.headerTitle}>Create Account</Text>
          <TextInput style={styles.input} placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          <TextInput style={styles.input} placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry />
          {status ? <Text style={styles.statusText}>{status}</Text> : null}
          <StyledButton title="Create Account" onPress={handleRegister} color="#10b981" />
          <TouchableOpacity onPress={() => { setView('login'); setStatus(''); }} style={styles.linkContainer}>
            <Text style={styles.linkText}>Have an account? Log in here</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  if (view === 'teacher-dashboard') {
    return (
      <View style={styles.appContainer}>
        <NavigationShell role="teacher" activeTab={activeTab} setActiveTab={setActiveTab} onLogout={handleLogout} />
        
        <ScrollView style={styles.mainContent}>
          {activeTab === 'profile' && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>My Teacher Profile</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 20 }}>
                {profilePicUrl ? (
                  Platform.OS === 'web' ? 
                    <img src={profilePicUrl} alt="Profile" style={{ width: 80, height: 80, borderRadius: 40, marginRight: 15 }} /> :
                    <Image source={{ uri: profilePicUrl }} style={{ width: 80, height: 80, borderRadius: 40, marginRight: 15 }} />
                ) : (
                  <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: '#e2e8f0', marginRight: 15, justifyContent: 'center', alignItems: 'center' }}>
                    <Text style={{ color: '#64748b', fontSize: 24 }}>?</Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, fontWeight: 'bold' }}>{email}</Text>
                </View>
              </View>

              <TextInput style={[styles.input, { height: 80 }]} placeholder="Bio..." value={profileBio} onChangeText={setProfileBio} multiline />
              <TextInput style={styles.input} placeholder="Social Link..." value={profileSocial} onChangeText={setProfileSocial} autoCapitalize="none" />
              
              <Text style={styles.label}>Profile Picture:</Text>
              {Platform.OS === 'web' && <input id="profile-pic-input" type="file" accept="image/*" style={{display: 'none'}} onChange={(e) => setProfilePicFile(e.target.files[0])} />}
              <StyledButton title={Platform.OS === 'web' ? "Choose Image" : "Select from Gallery"} onPress={handleProfilePicSelect} color="#64748b" />
              {profilePicFile && <Text style={styles.fileName}>Image selected!</Text>}
              
              <StyledButton title={savingProfile ? 'Saving...' : 'Save Profile'} onPress={saveTeacherProfile} disabled={savingProfile} />
            </View>
          )}

          {activeTab === 'create' && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{editingLessonId ? 'Edit Lesson' : 'New Lesson'}</Text>
              <TextInput style={styles.input} placeholder="Title" value={lessonTitle} onChangeText={setLessonTitle} />
              <TextInput style={styles.input} placeholder="Description" value={lessonDesc} onChangeText={setLessonDesc} />
              <TextInput style={[styles.input, { height: 60 }]} placeholder="YouTube Link (Optional)" value={lessonContent} onChangeText={setLessonContent} multiline />
              
              <Text style={styles.label}>Attach File:</Text>
              {Platform.OS === 'web' && <input id="lesson-file-input" type="file" accept="image/*,application/pdf" style={{display: 'none'}} onChange={(e) => setSelectedFile(e.target.files[0])} />}
              <StyledButton title={Platform.OS === 'web' ? "Choose File" : "Select Image or PDF"} onPress={handleLessonFileSelect} color="#64748b" />
              {selectedFile && <Text style={styles.fileName}>File: {selectedFile.name}</Text>}
              
              <StyledButton title={uploading ? 'Uploading...' : (editingLessonId ? 'Update' : 'Publish')} onPress={handleSaveLesson} color={editingLessonId ? '#f59e0b' : '#10b981'} disabled={uploading} />
              {editingLessonId && <TouchableOpacity onPress={cancelEdit} style={{ marginTop: 15, alignItems: 'center' }}><Text style={{ color: '#64748b' }}>Cancel</Text></TouchableOpacity>}
            </View>
          )}

          {activeTab === 'dashboard' && (
            <View style={{ padding: 20 }}>
              {/* NEW: Teacher Stats Card */}
              <View style={[styles.card, { backgroundColor: '#4f46e5', padding: 20, marginBottom: 20 }]}>
                <Text style={{ color: '#fff', fontSize: 14, fontWeight: '600' }}>Total Published Lessons</Text>
                <Text style={{ color: '#fff', fontSize: 32, fontWeight: 'bold', marginTop: 5 }}>{myLessons.length}</Text>
              </View>

              <Text style={styles.sectionTitleOutside}>My Published Lessons</Text>
              {loadingMyLessons ? <ActivityIndicator size="large" color="#4f46e5" /> : (
                myLessons.map((lesson) => (
                  <View key={lesson.id} style={styles.lessonCard}>
                    <Text style={styles.lessonTitle}>{lesson.title}</Text>
                    <Text style={styles.lessonDesc}>{lesson.description}</Text>
                    <View style={styles.actionRow}>
                      <View style={{ flex: 1, marginRight: 10 }}><StyledButton title="Edit" onPress={() => startEdit(lesson)} color="#f59e0b" /></View>
                      <View style={{ flex: 1 }}><StyledButton title="Delete" onPress={() => handleDeleteLesson(lesson.id)} color="#ef4444" /></View>
                    </View>
                  </View>
                ))
              )}
              {myLessons.length === 0 && !loadingMyLessons && <Text style={styles.emptyText}>You haven't published any lessons yet.</Text>}
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.appContainer}>
      <NavigationShell role="student" activeTab={activeTab} setActiveTab={setActiveTab} onLogout={handleLogout} />
      
      <ScrollView style={styles.mainContent}>
        {activeTab === 'feed' && (
          <View style={{ padding: 20 }}>
            {/* NEW: Student Progress Bar */}
            <View style={styles.card}>
              <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#0f172a', marginBottom: 10 }}>Your Progress</Text>
              <View style={{ height: 10, backgroundColor: '#e2e8f0', borderRadius: 5, overflow: 'hidden', marginBottom: 8 }}>
                <View style={{ height: '100%', width: `${lessons.length > 0 ? (completedLessonIds.length / lessons.length) * 100 : 0}%`, backgroundColor: '#10b981' }} />
              </View>
              <Text style={{ fontSize: 12, color: '#64748b' }}>{completedLessonIds.length} of {lessons.length} lessons completed</Text>
            </View>

            {/* NEW: Continue Learning Card */}
            {lessons.length > 0 && completedLessonIds.length < lessons.length && (
              <View style={styles.card}>
                <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#4f46e5', marginBottom: 10 }}>🎸 Continue Learning</Text>
                {(() => {
                  const nextLesson = lessons.find(l => !completedLessonIds.includes(l.id));
                  if (!nextLesson) return null;
                  return (
                    <View>
                      <Text style={styles.lessonTitle}>{nextLesson.title}</Text>
                      <Text style={styles.lessonDesc}>{nextLesson.description}</Text>
                      <StyledButton title="Start Lesson" onPress={() => {}} color="#4f46e5" />
                    </View>
                  );
                })()}
              </View>
            )}

            <Text style={styles.sectionTitleOutside}>All Lessons</Text>
            {loadingLessons ? <ActivityIndicator size="large" style={{ marginTop: 50 }} /> : (
              lessons.map((lesson) => {
                const videoId = getYouTubeId(lesson.content);
                const isCompleted = completedLessonIds.includes(lesson.id);
                const lessonComments = comments.filter(c => c.lessonId === lesson.id);
                const teacher = teacherDataMap[lesson.teacherId] || {};
                const teacherName = teacher.email ? teacher.email.split('@')[0] : 'Unknown';
                
                return (
                  <View key={lesson.id} style={styles.lessonCard}>
                    <View style={styles.teacherHeader}>
                      {teacher.profilePic ? (
                        Platform.OS === 'web' ? 
                          <img src={teacher.profilePic} style={styles.teacherAvatar} /> :
                          <Image source={{ uri: teacher.profilePic }} style={styles.teacherAvatar} />
                      ) : (
                        <View style={styles.teacherAvatarPlaceholder}><Text style={{ color: '#fff', fontWeight: 'bold' }}>{teacherName.charAt(0).toUpperCase()}</Text></View>
                      )}
                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <Text style={styles.teacherName}>Taught by {teacherName}</Text>
                        {teacher.social ? (
                          Platform.OS === 'web' ? 
                            <a href={teacher.social} target="_blank" rel="noopener noreferrer" style={styles.teacherLink}>🔗 Visit Site</a> :
                            <Text onPress={() => Linking.openURL(teacher.social)} style={styles.teacherLink}>🔗 Visit Site</Text>
                        ) : null}
                      </View>
                    </View>

                    <Text style={styles.lessonTitle}>{lesson.title}</Text>
                    <Text style={styles.lessonDesc}>{lesson.description}</Text>
                    
                    {videoId ? (
                      Platform.OS === 'web' ? 
                        <iframe width="100%" height="220" src={`https://www.youtube.com/embed/${videoId}`} style={{ borderRadius: 8, marginTop: 15 }} /> :
                        <WebView source={{ uri: `https://www.youtube.com/embed/${videoId}` }} style={{ width: '100%', height: 220, borderRadius: 8, marginTop: 15, backgroundColor: '#000' }} />
                    ) : null}

                    {lesson.fileType && lesson.fileType.startsWith('image/') ? (
                      Platform.OS === 'web' ? 
                        <img src={lesson.fileUrl} style={{ width: '100%', borderRadius: 8, marginTop: 15 }} /> :
                        <Image source={{ uri: lesson.fileUrl }} style={{ width: '100%', height: 200, borderRadius: 8, marginTop: 15, resizeMode: 'cover' }} />
                    ) : null}

                    {lesson.fileType === 'application/pdf' && lesson.fileUrl ? (
                      Platform.OS === 'web' ? 
                        <a href={lesson.fileUrl} target="_blank" rel="noopener noreferrer" style={styles.pdfButton}>📄 View PDF</a> :
                        <TouchableOpacity onPress={() => Linking.openURL(lesson.fileUrl)} style={styles.pdfButton}><Text style={{ color: '#fff', fontWeight: '700' }}>📄 View PDF</Text></TouchableOpacity>
                    ) : null}

                    <StyledButton title={isCompleted ? "Completed ✓" : "Mark as Complete"} onPress={() => toggleComplete(lesson.id)} color={isCompleted ? "#10b981" : "#4f46e5"} />

                    <View style={styles.commentsContainer}>
                      <Text style={styles.commentsHeader}>Discussion ({lessonComments.length})</Text>
                      {lessonComments.map((comment) => (
                        <View key={comment.id} style={styles.commentItem}>
                          <Text style={styles.commentUser}>{comment.userEmail.split('@')[0]}</Text>
                          <Text style={styles.commentText}>{comment.text}</Text>
                        </View>
                      ))}
                      <View style={styles.commentInputRow}>
                        <TextInput style={styles.commentInput} placeholder="Write a comment..." value={commentInputs[lesson.id] || ''} onChangeText={(text) => setCommentInputs(prev => ({ ...prev, [lesson.id]: text }))} />
                        <TouchableOpacity onPress={() => postComment(lesson.id)} style={styles.smallPostButton}><Text style={styles.smallPostButtonText}>Post</Text></TouchableOpacity>
                      </View>
                    </View>
                  </View>
                );
              })
            )}
            {lessons.length === 0 && !loadingLessons && <Text style={styles.emptyText}>No lessons available yet.</Text>}
          </View>
        )}

        {activeTab === 'progress' && (
          <View style={{ padding: 20 }}>
            <Text style={styles.sectionTitleOutside}>My Completed Lessons</Text>
            {lessons.filter(l => completedLessonIds.includes(l.id)).map((lesson) => (
              <View key={lesson.id} style={styles.lessonCard}>
                <Text style={styles.lessonTitle}>{lesson.title}</Text>
                <Text style={{ color: '#10b981', fontWeight: 'bold' }}>Completed ✓</Text>
              </View>
            ))}
            {completedLessonIds.length === 0 && <Text style={styles.emptyText}>No completed lessons yet.</Text>}
          </View>
        )}

        {activeTab === 'profile' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Student Profile</Text>
            <Text style={{ fontSize: 16, marginBottom: 20 }}>Logged in as: {email}</Text>
            <StyledButton title="Log Out" onPress={handleLogout} color="#ef4444" />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  centerContent: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  
  appContainer: { flex: 1, flexDirection: Platform.OS === 'web' ? 'row' : 'column', backgroundColor: '#f8fafc' },
  mainContent: { flex: 1 },
  
  webSidebar: { width: 250, backgroundColor: '#ffffff', borderRightWidth: 1, borderRightColor: '#e2e8f0', padding: 20, flexDirection: 'column', height: '100%' },
  sidebarTitle: { fontSize: 20, fontWeight: 'bold', color: '#4f46e5', marginBottom: 40, textAlign: 'center' },
  webTabItem: { flexDirection: 'row', alignItems: 'center', padding: 15, borderRadius: 10, marginBottom: 10 },
  webTabActive: { backgroundColor: '#eff6ff' },
  webTabText: { fontSize: 16, color: '#64748b', marginLeft: 15, fontWeight: '600' },
  webTabTextActive: { color: '#4f46e5', fontWeight: 'bold' },

  mobileBottomBar: { flexDirection: 'row', backgroundColor: '#ffffff', borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingBottom: 20, paddingTop: 10, justifyContent: 'space-around' },
  mobileTabItem: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  mobileTabText: { fontSize: 10, color: '#94a3b8', marginTop: 4 },
  mobileTabTextActive: { color: '#4f46e5', fontWeight: 'bold' },
  
  tabIcon: { fontSize: 24 },

  dashboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, paddingTop: 50, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  dashboardTitle: { fontSize: 22, fontWeight: 'bold', color: '#0f172a' },
  card: { width: '100%', maxWidth: 500, alignSelf: 'center', backgroundColor: '#ffffff', borderRadius: 16, padding: 30, marginBottom: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 3, borderWidth: 1, borderColor: '#f1f5f9' },
  lessonCard: { width: '100%', maxWidth: 600, alignSelf: 'center', backgroundColor: '#ffffff', borderRadius: 16, padding: 24, marginBottom: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2, borderWidth: 1, borderColor: '#f1f5f9' },
  headerTitle: { fontSize: 28, fontWeight: '800', textAlign: 'center', marginBottom: 20, color: '#0f172a' },
  sectionTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 20, color: '#0f172a' },
  sectionTitleOutside: { fontSize: 20, fontWeight: 'bold', marginBottom: 15, color: '#0f172a' },
  lessonTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 8, color: '#0f172a', marginTop: 15 },
  lessonDesc: { fontSize: 15, marginBottom: 10, color: '#475569', lineHeight: 22 },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: '#475569', textTransform: 'uppercase', letterSpacing: 0.5 },
  statusText: { marginTop: 15, fontSize: 14, color: '#64748b', textAlign: 'center' },
  errorText: { marginTop: 10, fontSize: 14, color: '#ef4444', textAlign: 'center', marginBottom: 10 },
  emptyText: { textAlign: 'center', color: '#94a3b8', fontSize: 16, marginTop: 40 },
  input: { width: '100%', height: 52, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 16, marginBottom: 16, fontSize: 16, color: '#0f172a' },
  button: { width: '100%', height: 52, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginTop: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 2 },
  buttonText: { fontSize: 16, fontWeight: 'bold', color: '#ffffff' },
  linkContainer: { marginTop: 24, alignItems: 'center' },
  linkText: { color: '#4f46e5', fontSize: 15, fontWeight: '600' },
  actionRow: { flexDirection: 'row', marginTop: 15 },
  commentsContainer: { marginTop: 25, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 20 },
  commentsHeader: { fontSize: 16, fontWeight: 'bold', color: '#0f172a', marginBottom: 15 },
  commentItem: { backgroundColor: '#f8fafc', padding: 12, borderRadius: 8, marginBottom: 10, borderWidth: 1, borderColor: '#f1f5f9' },
  commentUser: { fontSize: 12, fontWeight: 'bold', color: '#4f46e5', marginBottom: 4 },
  commentText: { fontSize: 14, color: '#334155', lineHeight: 20 },
  commentInputRow: { flexDirection: 'row', marginTop: 10, alignItems: 'center' },
  commentInput: { flex: 1, height: 44, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 12, fontSize: 14, marginRight: 10 },
  smallPostButton: { backgroundColor: '#4f46e5', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  smallPostButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  fileName: { fontSize: 12, color: '#4f46e5', marginBottom: 15, fontWeight: '600' },
  pdfButton: { display: 'flex', textAlign: 'center', marginVertical: 15, padding: 12, backgroundColor: '#4f46e5', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  teacherHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 15, paddingBottom: 15, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  teacherAvatar: { width: 50, height: 50, borderRadius: 25 },
  teacherAvatarPlaceholder: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#4f46e5', justifyContent: 'center', alignItems: 'center' },
  teacherName: { fontSize: 14, fontWeight: 'bold', color: '#0f172a' },
  teacherLink: { fontSize: 12, color: '#4f46e5', fontWeight: '600', marginTop: 2 }
});