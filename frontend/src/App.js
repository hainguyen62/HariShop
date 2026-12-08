import React, { useEffect } from 'react'
import { BrowserRouter as Router, Route, useLocation } from 'react-router-dom'
import { Container } from 'react-bootstrap'
import Header from './components/Header'
import Footer from './components/Footer'
import ChatWidget from './components/ChatWidget'
import CompareBar from './components/CompareBar'
import BackToTopButton from './components/BackToTopButton'
import SocketManager from './components/SocketManager'
import AuthGate from './components/AuthGate'
import PostLoginRedirect from './components/PostLoginRedirect'

import HomeScreen from './screens/HomeScreen'
import SmartSearchScreen from './screens/SmartSearchScreen'
import CompareScreen from './screens/CompareScreen'
import ProductScreen from './screens/ProductScreen'
import CartScreen from './screens/CartScreen'
import LoginScreen from './screens/LoginScreen'
import RegisterScreen from './screens/RegisterScreen'
import GoogleAuthScreen from './screens/GoogleAuthScreen'
import VerifyOtpScreen from './screens/VerifyOtpScreen'
import ForgotPasswordScreen from './screens/ForgotPasswordScreen'
import ResetPasswordScreen from './screens/ResetPasswordScreen'
import TrackingScreen from './screens/TrackingScreen'
import WarrantyCheckScreen from './screens/WarrantyCheckScreen'
import WarrantyPolicyScreen from './screens/WarrantyPolicyScreen'
import ReturnRequestScreen from './screens/ReturnRequestScreen'
import MyReturnsScreen from './screens/MyReturnsScreen'
import AdminReturnsScreen from './screens/AdminReturnsScreen'
import WarehouseSettingsScreen from './screens/WarehouseSettingsScreen'
import ProfileScreen from './screens/ProfileScreen'
import CheckoutScreen from './screens/CheckoutScreen'
import OrderScreen from './screens/OrderScreen'
import UserListScreen from './screens/UserListScreen'
import UserEditScreen from './screens/UserEditScreen'
import ProductListScreen from './screens/ProductListScreen'
import AdminRevenueScreen from './screens/AdminRevenueScreen'
import ProductEditScreen from './screens/ProductEditScreen'
import OrderListScreen from './screens/OrderListScreen'
import ProductAddScreen from './screens/ProductAddScreen'
import FilteredProductsScreen from './screens/FilteredProductsScreen'
import AddressBookScreen from './screens/AddressBookScreen'
import PlaceOrderScreen from './screens/PlaceOrderScreen'
import DatHangScreen from './screens/DatHangScreen'
import MyOrderScreen from './screens/MyOrderScreen'

// VOUCHER ADMIN
import VoucherListScreen from './screens/VoucherListScreen'
import StockImportScreen from './screens/StockImportScreen'
import StockCountHubScreen from './screens/StockCountHubScreen'
import CountSessionScreen from './screens/CountSessionScreen'
import StockCheckScreen from './screens/StockCheckScreen'
import ForecastScreen from './screens/ForecastScreen'
import AdminEInvoicesScreen from './screens/AdminEInvoicesScreen'
import AgingStockScreen from './screens/AgingStockScreen'
import VoucherEditScreen from './screens/VoucherEditScreen'
import AdminRoute from './components/AdminRoute'
import PrivateRoute from './components/PrivateRoute'

const ScrollToTop = () => {

  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: 'smooth'
    });
  }, [pathname]);

  return null;
};

const App = () => {
  return (
    <AuthGate>
    <Router>
      <PostLoginRedirect />
      <Header />
      <main className="page-layout"
        style={{
          minHeight: '100vh',
          background: 'var(--bg-main)',
          paddingTop: '24px',
          paddingBottom: '48px',
        }}
      >
        <Container>

          {/* ===== FILTER PAGES ===== */}
          <Route path='/brand/:value' component={FilteredProductsScreen} exact />
          <Route path='/brand/:value/page/:pageNumber' component={FilteredProductsScreen} exact />
          <Route path='/category/:value' component={FilteredProductsScreen} exact />
          <Route path='/category/:value/page/:pageNumber' component={FilteredProductsScreen} exact />
          <Route path='/price/:value' component={FilteredProductsScreen} exact />
          <Route path='/price/:value/page/:pageNumber' component={FilteredProductsScreen} exact />

          {/* ===== PRODUCT ===== */}
          <Route path='/product/:id' component={ProductScreen} />
          <Route path='/cart/:id?' component={CartScreen} />

          {/* ===== AUTH / USER ===== */}
          <Route path='/login' component={LoginScreen} />
          <Route path='/register' component={RegisterScreen} />
          <Route path='/google-auth' component={GoogleAuthScreen} />
          <Route path='/verify-otp' component={VerifyOtpScreen} />
          <Route path='/forgotpassword' component={ForgotPasswordScreen} />
          <Route path='/resetpassword/:token' component={ResetPasswordScreen} />
          <PrivateRoute path='/profile' component={ProfileScreen} />
          <PrivateRoute path='/addresslist' component={AddressBookScreen} />
          <PrivateRoute path='/placeorder' component={PlaceOrderScreen} />
          <PrivateRoute path='/dathang' component={DatHangScreen} />

          {/* ===== ORDER ===== */}
          <PrivateRoute path='/checkout' component={CheckoutScreen} />
          <PrivateRoute path='/doi-tra/:id' component={ReturnRequestScreen} exact />
          <PrivateRoute path='/my-returns' component={MyReturnsScreen} />
          <PrivateRoute path='/order/:id' component={OrderScreen} exact />
          <PrivateRoute path='/tracking/:id' component={TrackingScreen} />
          <Route path='/bao-hanh' component={WarrantyCheckScreen} />
          <Route path='/chinh-sach-bao-hanh' component={WarrantyPolicyScreen} />
          <PrivateRoute path='/myorders' component={MyOrderScreen} />

          {/* ===== ADMIN ===== */}
          <AdminRoute path='/admin/userlist' component={UserListScreen} />
          <AdminRoute path='/admin/user/:id/edit' component={UserEditScreen} />
          <AdminRoute path='/admin/productlist' component={ProductListScreen} exact />
          <AdminRoute path='/admin/productlist/:pageNumber' component={ProductListScreen} exact />
          <AdminRoute path='/admin/revenue' component={AdminRevenueScreen} exact />
          <AdminRoute path='/admin/product/new' component={ProductAddScreen} />
          <AdminRoute path='/admin/product/:id/edit' component={ProductEditScreen} />
          <AdminRoute path='/admin/orderlist' component={OrderListScreen} />
          <AdminRoute path='/admin/returns' component={AdminReturnsScreen} />

          {/* ===== VOUCHER ADMIN ===== */}
          <AdminRoute path='/admin/voucherlist' component={VoucherListScreen} />
          <AdminRoute path='/admin/imports' component={StockImportScreen} />
          <AdminRoute path='/admin/stock-count' component={StockCountHubScreen} />
          <AdminRoute path='/admin/count-sessions/:id' component={CountSessionScreen} />
          <AdminRoute path='/admin/count-sessions' exact component={StockCountHubScreen} />
          <AdminRoute path='/admin/unit-labels' component={StockCountHubScreen} />
          <AdminRoute path='/admin/forecast' component={ForecastScreen} />
          <AdminRoute path='/admin/einvoices' component={AdminEInvoicesScreen} />
          <AdminRoute path='/admin/aging-stock' component={AgingStockScreen} />
          <AdminRoute path='/admin/stock-check/:id' component={StockCheckScreen} />
          <AdminRoute path='/admin/voucher/new' component={VoucherEditScreen} />
          <AdminRoute path='/admin/voucher/:id/edit' component={VoucherEditScreen} />

          <AdminRoute path='/admin/warehouse' component={WarehouseSettingsScreen} />

          {/* ===== SEARCH & HOME ===== */}

          <Route path='/search/:keyword' component={HomeScreen} exact />
          <Route path='/search/:keyword/page/:pageNumber' component={HomeScreen} exact />
          <Route path='/smart-search' component={SmartSearchScreen} exact />
          <Route path='/compare' component={CompareScreen} exact />
          <Route path='/page/:pageNumber' component={HomeScreen} exact />
          <Route path='/' component={HomeScreen} exact />
          
          <ScrollToTop />
        </Container>
      </main>
      <Footer />
      <ChatWidget />
      <CompareBar />
      <BackToTopButton />
      <SocketManager />
    </Router>
    </AuthGate>
  )
}

export default App